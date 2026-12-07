import * as z from 'zod'
import { BUILTIN_PROCEDURAL_ASSET_IDS, loadProceduralAssetLibrary } from './motion3d-asset-library'
import { GeneratedVideoAssetSchema } from './motion3d-assets'
import { validateMotion3dCodeBody } from './motion3d-code-sandbox'
import { id } from './motion3d-stage-spec'
import {
  designProducerAssets,
  requestValidatedProducerJson,
  type ProducerScript,
  type VideoProducerRequest,
  type VideoProducerRole
} from './video-producer-planning'

const MAX_BATCH = 6
const MAX_REPAIR_ATTEMPTS = 2
const MAX_PREV_CODE = 8_000
const ASSET_ERR = 'video_studio_auto_3d_asset_failed'
const SINGLE_RULE =
  'Return ONLY a single valid JSON object { "id", "label", "parts", "code" } with no Markdown fences or prose.'

const codeFields = {
  id,
  label: z.string().trim().min(1).max(120),
  parts: z.array(id).max(32),
  code: z.string().trim().min(10).max(24_000)
}
const ReplyItemSchema = z.strictObject(codeFields)
const SingleReplySchema = z.preprocess(
  (v) => (Array.isArray(v) && v.length === 1 ? v[0] : v),
  ReplyItemSchema
)
const BatchReplySchema = z.preprocess(
  (v) => (v && typeof v === 'object' && !Array.isArray(v) && 'id' in v ? [v] : v),
  z.array(z.unknown())
)

export const GeneratedCodeAssetSchema = z.strictObject({ mode: z.literal('code'), ...codeFields })
export type GeneratedCodeAsset = z.infer<typeof GeneratedCodeAssetSchema>
export const GeneratedJsonAssetSchema = z.strictObject({
  mode: z.literal('json-fallback'),
  asset: GeneratedVideoAssetSchema
})
export type GeneratedJsonAsset = z.infer<typeof GeneratedJsonAssetSchema>
export const GeneratedMotionAssetSchema = z.discriminatedUnion('mode', [
  GeneratedCodeAssetSchema,
  GeneratedJsonAssetSchema
])
export type GeneratedMotionAsset = z.infer<typeof GeneratedMotionAssetSchema>

export const CODE_ASSET_GUIDE = `Return JSON array: [{ "id": "slug", "label": "Name", "parts": ["part-name"], "code": "JS body of createAsset(THREE, kit)" }] matching every requested ID.
IDs and parts must be lowercase ASCII slugs starting with a letter (a-z, 0-9, -, _, max 64 chars).
Available kit methods: kit.mat(color, { preset?, roughness?, metalness?, opacity?, emissive?, emissiveIntensity?, map? }), kit.emitter(color, intensity), kit.roundedBlock(w, h, d, radiusRatio, mat), kit.tube(points, radius, mat), kit.extrude(pointsOrShape, depth, bevel, mat), kit.lathe(profile, mat), kit.coin(r, len, mat), kit.ring(outerRadius, tubeRadius, mat), kit.canvasTexture(w, h, (ctx, w, h) => ...), kit.groundObject(obj, 0), kit.rand(seed).
Rules: build connected parent-child THREE.Group hierarchies with true 3D thickness (never flat z = 0 sticks); add visible rotational markings (spokes/rims/hubs on wheels, painted stripes/seams via kit.canvasTexture on spheres/cylinders); rest bottom near y = 0 via kit.groundObject(root, 0); return { root, parts: { ... } } exposing every declared part ID.
Forbidden: import, export, fetch, window, document, globalThis, eval, Function, Math.random, setTimeout, requestAnimationFrame, external URLs.`

export function generatedCodeAssetPath(assetId: string): string {
  return `assets/models/${id.parse(assetId)}.js`
}

function formatError(error: unknown): string {
  const cause = error instanceof Error && error.cause ? error.cause : error
  return cause instanceof z.ZodError
    ? cause.issues
        .slice(0, 8)
        .map((i) => `${i.path.join('.') || '<root>'}: ${i.message}`)
        .join('; ')
    : cause instanceof Error
      ? cause.message
      : String(cause)
}

function validateCandidate(
  candidate: z.infer<typeof ReplyItemSchema>,
  expectedId: string
): { ok: true; asset: GeneratedCodeAsset } | { ok: false; violations: string[] } {
  if (candidate.id !== expectedId) {
    return {
      ok: false,
      violations: [`Returned asset id "${candidate.id}" does not match "${expectedId}".`]
    }
  }
  const checked = validateMotion3dCodeBody(candidate.code, 'asset')
  if (!checked.ok) {
    return checked
  }
  const parsed = GeneratedCodeAssetSchema.safeParse({
    mode: 'code',
    id: candidate.id,
    label: candidate.label,
    parts: [...new Set(candidate.parts)],
    code: checked.normalizedBody
  })
  return parsed.success
    ? { ok: true, asset: parsed.data }
    : { ok: false, violations: [formatError(parsed.error)] }
}

function shotsFor(plan: ProducerScript, assetIds: readonly string[]): ProducerScript['shots'] {
  const target = new Set(assetIds)
  const matching = plan.shots.filter((shot) => shot.assetIds.some((item) => target.has(item)))
  return matching.length > 0 ? matching : plan.shots
}

async function requestSingleAsset(
  request: VideoProducerRequest,
  role: VideoProducerRole,
  assetId: string,
  maxAttempts: number,
  signal: AbortSignal,
  buildPrompt: (attempt: number, violations: readonly string[], prevCode?: string) => string,
  seed?: { violations?: readonly string[]; code?: string }
): Promise<{ ok: true; asset: GeneratedCodeAsset } | { ok: false; violations: string[] }> {
  let violations = [...(seed?.violations ?? [])]
  let prevCode = seed?.code
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    signal.throwIfAborted()
    try {
      const candidate = await requestValidatedProducerJson({
        request,
        role,
        schema: SingleReplySchema,
        signal,
        maxRetries: 0,
        errorCode: ASSET_ERR,
        prompt: `${SINGLE_RULE}\n${CODE_ASSET_GUIDE}\n${buildPrompt(attempt, violations, prevCode)}`
      })
      const checked = validateCandidate(candidate, assetId)
      if (checked.ok) {
        return checked
      }
      violations = checked.violations
      prevCode = candidate.code
    } catch (error) {
      if (signal.aborted) {
        throw error
      }
      violations = [formatError(error)]
    }
  }
  return { ok: false, violations }
}

async function requestBatch(
  request: VideoProducerRequest,
  plan: ProducerScript,
  chunk: readonly string[],
  signal: AbortSignal
) {
  const chunkSet = new Set(chunk)
  const candidates = new Map<string, z.infer<typeof ReplyItemSchema>>()
  const errors = new Map<string, { violations: string[]; code?: string }>()
  try {
    const rawItems = await requestValidatedProducerJson({
      request,
      role: 'asset-artist',
      schema: BatchReplySchema,
      signal,
      maxRetries: 0,
      errorCode: ASSET_ERR,
      prompt: [
        'Return ONLY valid JSON with no Markdown fences or prose.',
        CODE_ASSET_GUIDE,
        `Reusable library assets supplied automatically by ID: ${BUILTIN_PROCEDURAL_ASSET_IDS.join(', ')}.`,
        'Return a JSON array with one entry per ID in requestedIds.',
        JSON.stringify({ storyboard: shotsFor(plan, chunk), requestedIds: chunk })
      ].join('\n')
    })
    for (const rawItem of rawItems) {
      const parsed = ReplyItemSchema.safeParse(rawItem)
      if (parsed.success && chunkSet.has(parsed.data.id) && !candidates.has(parsed.data.id)) {
        candidates.set(parsed.data.id, parsed.data)
      } else if (!parsed.success && rawItem && typeof rawItem === 'object') {
        const parsedRec = z.record(z.string(), z.unknown()).safeParse(rawItem)
        const rec = parsedRec.success ? parsedRec.data : {}
        const rawId = typeof rec.id === 'string' ? rec.id : undefined
        if (rawId && chunkSet.has(rawId) && !candidates.has(rawId) && !errors.has(rawId)) {
          errors.set(rawId, {
            violations: [formatError(parsed.error)],
            code: typeof rec.code === 'string' ? rec.code : undefined
          })
        }
      }
    }
  } catch (error) {
    if (signal.aborted) {
      throw error
    }
    const reason = formatError(error)
    chunk.forEach((key) => errors.set(key, { violations: [`Initial batch failed: ${reason}`] }))
  }
  return { candidates, errors }
}

export async function designCodeAssetsWithFallback(params: {
  request: VideoProducerRequest
  plan: ProducerScript
  signal: AbortSignal
  projectDir?: string
  onLog?: (line: string) => void
}): Promise<GeneratedMotionAsset[]> {
  const { request, plan, signal, projectDir, onLog } = params
  const requestedIds = [...new Set(plan.shots.flatMap(({ assetIds }) => assetIds))]
  if (requestedIds.length === 0) {
    return []
  }
  const library = await loadProceduralAssetLibrary(projectDir)
  const resolved = new Map<string, GeneratedMotionAsset>()
  const missingIds: string[] = []
  for (const assetId of requestedIds) {
    const preset = library.get(assetId)
    if (preset) {
      resolved.set(assetId, { mode: 'json-fallback', asset: preset })
    } else {
      missingIds.push(assetId)
    }
  }

  for (let offset = 0; offset < missingIds.length; offset += MAX_BATCH) {
    signal.throwIfAborted()
    const chunk = missingIds.slice(offset, offset + MAX_BATCH)
    const { candidates, errors } = await requestBatch(request, plan, chunk, signal)
    for (const assetId of chunk) {
      const candidate = candidates.get(assetId)
      const checked = candidate ? validateCandidate(candidate, assetId) : null
      if (checked?.ok) {
        resolved.set(assetId, checked.asset)
        continue
      }
      const batchErr = errors.get(assetId)
      const relevantShots = shotsFor(plan, [assetId])
      const repaired = await requestSingleAsset(
        request,
        'asset-artist',
        assetId,
        MAX_REPAIR_ATTEMPTS,
        signal,
        (attempt, violations, prevCode) =>
          `Repair asset "${assetId}" (attempt ${attempt} of ${MAX_REPAIR_ATTEMPTS}). Fix every violation listed below and keep "id" equal to "${assetId}".\n${JSON.stringify({ assetId, violations, previousCode: prevCode?.slice(0, MAX_PREV_CODE), storyboard: relevantShots })}`,
        {
          violations: checked
            ? checked.violations
            : (batchErr?.violations ?? [`Asset "${assetId}" was missing from batch response.`]),
          code: candidate?.code ?? batchErr?.code
        }
      )
      if (repaired.ok) {
        resolved.set(assetId, repaired.asset)
        continue
      }
      onLog?.(`[assets] "${assetId}" fell back to procedural JSON after code validation failed`)
      const shots = relevantShots.map((shot) => ({ ...shot, assetIds: [assetId] }))
      const fallback = (
        await designProducerAssets(request, { ...plan, shots }, signal, { projectDir })
      ).find((item) => item.id === assetId)
      if (!fallback) {
        throw new Error(ASSET_ERR)
      }
      resolved.set(assetId, { mode: 'json-fallback', asset: fallback })
    }
  }
  return requestedIds.map((assetId) => resolved.get(assetId)!)
}

export async function reviseCodeAsset(params: {
  request: VideoProducerRequest
  asset: GeneratedCodeAsset
  plan: ProducerScript
  errorDetail: string
  signal: AbortSignal
}): Promise<GeneratedCodeAsset> {
  const { request, asset, plan, errorDetail, signal } = params
  const shots = shotsFor(plan, [asset.id])
  const revised = await requestSingleAsset(
    request,
    'revision',
    asset.id,
    2,
    signal,
    (_attempt, violations, prevCode) =>
      [
        `Revise asset "${asset.id}" to fix the reported issue while preserving "id": "${asset.id}".`,
        ...(violations.length > 0 ? [`Previous revision failed: ${violations.join('; ')}`] : []),
        JSON.stringify({
          asset: {
            id: asset.id,
            label: asset.label,
            parts: asset.parts,
            code: (prevCode ?? asset.code).slice(0, MAX_PREV_CODE)
          },
          errorDetail,
          shots
        })
      ].join('\n')
  )
  if (!revised.ok) {
    throw new Error(ASSET_ERR, {
      cause: new Error(revised.violations.join('; ') || 'Asset revision failed validation')
    })
  }
  return revised.asset
}
