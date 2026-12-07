import * as z from 'zod'
import type { GeneratedMotionAsset } from './motion3d-asset-coder'
import type { GeneratedSceneMotion, GeneratedVideoAsset } from './motion3d-assets'
import { AUDIO_MOODS, SfxCueSchema } from './motion3d-audio-library'
import { validateMotion3dCodeBody } from './motion3d-code-sandbox'
import { Callout3dSchema, DataCardSchema, OVERLAY_STYLES } from './motion3d-editorial-spec'
import { normalizeSceneMotionInput } from './motion3d-scene-normalizer'
import { fraction } from './motion3d-stage-spec'
import type { NarrationCue } from './producer-narration-cues'
import {
  animateProducerShot,
  designProducerAssets,
  requestValidatedProducerJson,
  type ProducerShot,
  type VideoProducerRequest,
  type VideoProducerRole
} from './video-producer-planning'

const MAX_REPAIR_ATTEMPTS = 2
const MAX_PREV_CODE = 16_000
const SCENE_ERR = 'video_studio_auto_3d_plan_invalid'

const isRec = (v: unknown): v is Record<string, unknown> =>
  Boolean(v) && typeof v === 'object' && !Array.isArray(v)
const isBlank = (v: unknown): boolean => v === null || (typeof v === 'string' && !v.trim())
const roundUnit = (v: number): number => Math.round(Math.min(1, Math.max(0, v)) * 1e4) / 1e4
const beatAt = (b: unknown): number | undefined =>
  isRec(b) && typeof b.at === 'number' && Number.isFinite(b.at) ? b.at : undefined

function normalizeHudRecord(raw: unknown, beats?: unknown): unknown {
  if (!isRec(raw)) {
    return raw
  }
  const src: Record<string, unknown> = {
    ...raw,
    ...(isBlank(raw.eyebrow) ? { eyebrow: undefined } : {}),
    ...(isBlank(raw.brandTag) ? { brandTag: undefined } : {})
  }
  if ('scene' in src || 'scenes' in src || 'motion' in src) {
    return src
  }
  const injectBeats = beats !== undefined && !('beats' in src)
  const out = normalizeSceneMotionInput(injectBeats ? { ...src, beats } : src)
  if (injectBeats && isRec(out)) {
    const { beats: _ignored, ...rest } = out
    return rest
  }
  return out
}

function normalizeSceneCodeInput(raw: unknown): unknown {
  const first = Array.isArray(raw) && raw.length === 1 ? raw[0] : raw
  if (!isRec(first)) {
    return first
  }
  const nested = Array.isArray(first.scenes) ? first.scenes[0] : first.scene
  const obj = first.code === undefined && isRec(nested) ? nested : first
  const next: Record<string, unknown> = {
    ...obj,
    ...(isBlank(obj.continuityNote) ? { continuityNote: undefined } : {})
  }
  const rawBeats = Array.isArray(next.beats) ? next.beats : undefined
  const beatMax = (rawBeats ?? []).reduce<number>((m, b) => Math.max(m, beatAt(b) ?? 1), 1)
  if (rawBeats && beatMax > 1) {
    next.beats = rawBeats.map((b) => {
      const at = beatAt(b)
      return at !== undefined
        ? { ...(b as Record<string, unknown>), at: roundUnit(at / beatMax) }
        : b
    })
    if (isRec(next.hud)) {
      next.hud = normalizeHudRecord(next.hud, rawBeats)
    }
  }
  return next
}

export const SceneCodeHudSchema = z.preprocess(
  (raw) => normalizeHudRecord(raw),
  z.strictObject({
    eyebrow: z.string().trim().min(1).max(60).optional(),
    brandTag: z.string().trim().min(1).max(28).optional(),
    overlayStyle: z.enum(OVERLAY_STYLES).default('lab-hud'),
    emphasisWords: z.array(z.string().trim().min(1).max(40)).max(6).optional(),
    musicMood: z.enum(AUDIO_MOODS).optional(),
    sfxCues: z.array(SfxCueSchema).max(8).optional(),
    callouts: z.array(Callout3dSchema).max(12).optional(),
    dataCards: z.array(DataCardSchema).max(4).optional()
  })
)
export type SceneCodeHud = z.infer<typeof SceneCodeHudSchema>

export const GeneratedSceneCodeSchema = z.preprocess(
  normalizeSceneCodeInput,
  z.strictObject({
    code: z.string().trim().min(10).max(32_000),
    hud: SceneCodeHudSchema,
    beats: z
      .array(z.strictObject({ at: fraction, action: z.string().trim().min(1).max(240) }))
      .min(1)
      .max(12)
      .refine(
        (beats) => beats.every((b, i) => i === 0 || beats[i - 1]!.at < b.at),
        'Beat times must increase strictly'
      ),
    continuityNote: z.string().trim().max(280).optional()
  })
)
export type GeneratedSceneCode = z.infer<typeof GeneratedSceneCodeSchema>

export type SceneAnimationResult =
  | { visualMode: 'code'; sceneCode: GeneratedSceneCode }
  | {
      visualMode: 'json-fallback'
      motion: GeneratedSceneMotion
      fallbackAssets?: GeneratedVideoAsset[]
    }

export const CODE_SCENE_GUIDE = `Return ONLY a single valid JSON object (no Markdown fences or prose): { "code": "JS body of createScene(THREE, kit, assets)", "hud": { "eyebrow"?, "overlayStyle": "lab-hud", "emphasisWords"?, "musicMood"?, "sfxCues"?, "callouts"?, "dataCards"? }, "beats": [{ "at": 0.2, "action": "..." }], "continuityNote"?: "..." }.
Instantiate assets via assets['<assetId>']() -> { root, parts }. Fit 9:16 portrait via kit.fitPortrait(group, { maxWidth: 2.1, groundY: 0 }) or kit.groundObject(obj, 0).
Mandatory 3D perspective framing: inside update(localSeconds, progress, camera), call kit.orbitCamera(camera, { target, radius: 6.4..7.6, azimuth: [startRad, endRad], elevation: 1.8..2.6, fov: 36, dolly: 0.25..0.5 }, progress) with 3/4 angle (|azimuth| >= 0.25, sweep >= 0.35 rad) — never flat straight-on side view.
Drive continuous deterministic motion in update(localSeconds, progress, camera) using kit.smooth, Math.sin, kit.particles, emissive glow shifts, cutaways, or exploded reveals aligned with narration cues. Kit: mat, emitter, roundedBlock, tube, extrude, lathe, coin, ring, canvasTexture, particles, groundObject, fitPortrait, orbitCamera, smooth, lerp, clamp, fract, easeInOut, rand.
Return { root, anchors: { ... }, update(localSeconds, progress, camera) } exposing THREE.Object3D entries in anchors for every hud.callouts[].anchor.anchorKey; all anchors keys and anchorKey values MUST be lowercase ASCII slugs (e.g. "rear_wheel", "front_hub", matching /^[a-z][a-z0-9]*(?:[-_][a-z0-9]+)*$/, NEVER camelCase). HUD shapes: callouts [{ id, label, anchor: { anchorKey, offset? } | { position }, screenOffset?, tone?, startAt?, endAt? }], dataCards [{ id, eyebrow, value, animateFrom?, animateTo?, unit?, badge?, startAt?, endAt? }], sfxCues [{ at, type }]. Use plain uppercase hud.eyebrow (e.g. "FENOMENA", NO numeric prefix), hud.overlayStyle: "lab-hud", omit hud.brandTag, and 1-12 strictly increasing beats in (0, 1).
Forbidden: import, export, fetch, window, document, globalThis, eval, Function, Math.random, setTimeout, requestAnimationFrame, external URLs.`

export function generatedSceneCodePath(sceneIndex: number): string {
  const index = Math.trunc(sceneIndex)
  if (!Number.isInteger(index) || index < 0) {
    throw new Error(`Invalid scene index: ${sceneIndex}`)
  }
  return `scenes/scene-${index + 1}.js`
}

type SceneCodeBaseParams = {
  request: VideoProducerRequest
  shot: ProducerShot
  sceneIndex: number
  assets: readonly GeneratedMotionAsset[]
  narrationSeconds: number
  durationSeconds: number
  captions?: readonly NarrationCue[]
  signal: AbortSignal
}

function buildSceneContext(p: SceneCodeBaseParams & { priorContinuity?: string }) {
  const wanted = new Set(p.shot.assetIds)
  return {
    sceneIndex: p.sceneIndex + 1,
    shot: p.shot,
    assets: p.assets
      .filter((a) => wanted.has(a.mode === 'code' ? a.id : a.asset.id))
      .map((a) =>
        a.mode === 'code'
          ? { id: a.id, label: a.label, parts: [...a.parts] }
          : { id: a.asset.id, label: a.asset.label, parts: a.asset.components.map((c) => c.id) }
      ),
    narrationSeconds: p.narrationSeconds,
    durationSeconds: p.durationSeconds,
    ...(p.captions?.length ? { captions: p.captions } : {}),
    ...(p.priorContinuity ? { priorContinuity: p.priorContinuity } : {})
  }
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

async function requestValidatedSceneCode(
  request: VideoProducerRequest,
  role: VideoProducerRole,
  maxAttempts: number,
  signal: AbortSignal,
  buildPrompt: (attempt: number, violations: readonly string[], prevCode?: string) => string
): Promise<{ ok: true; sceneCode: GeneratedSceneCode } | { ok: false; violations: string[] }> {
  let violations: string[] = []
  let prevCode: string | undefined
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    signal.throwIfAborted()
    try {
      const parsed = await requestValidatedProducerJson({
        request,
        role,
        schema: GeneratedSceneCodeSchema,
        signal,
        maxRetries: 0,
        errorCode: SCENE_ERR,
        prompt: `${CODE_SCENE_GUIDE}\n${buildPrompt(attempt, violations, prevCode)}`
      })
      const checked = validateMotion3dCodeBody(parsed.code, 'scene')
      if (checked.ok) {
        return { ok: true, sceneCode: { ...parsed, code: checked.normalizedBody } }
      }
      violations = checked.violations
      prevCode = parsed.code
    } catch (error) {
      if (signal.aborted) {
        throw error
      }
      violations = [formatError(error)]
    }
  }
  return { ok: false, violations }
}

export async function animateSceneCodeWithFallback(
  params: SceneCodeBaseParams & {
    priorContinuity?: string
    priorMotion?: GeneratedSceneMotion
    recurringQaRules?: readonly string[]
    projectDir?: string
    onLog?: (line: string) => void
  }
): Promise<SceneAnimationResult> {
  const { request, shot, sceneIndex, assets, recurringQaRules, projectDir, signal, onLog } = params
  const sceneNum = sceneIndex + 1
  const context = buildSceneContext(params)
  const generated = await requestValidatedSceneCode(
    request,
    'animator',
    1 + MAX_REPAIR_ATTEMPTS,
    signal,
    (attempt, violations, prevCode) =>
      [
        attempt === 1
          ? `Animate scene ${sceneNum} using the supplied asset factories and narration timing.`
          : `Repair scene ${sceneNum} (repair attempt ${attempt - 1} of ${MAX_REPAIR_ATTEMPTS}). Fix every violation listed below.`,
        violations.length > 0 ? `Violations: ${violations.join('; ')}` : '',
        recurringQaRules?.length
          ? `Lessons learned from prior QA reviews (strictly obey): ${recurringQaRules.join(' ')}`
          : '',
        JSON.stringify(
          attempt === 1
            ? context
            : {
                ...context,
                violations,
                ...(prevCode ? { previousCode: prevCode.slice(0, MAX_PREV_CODE) } : {})
              }
        )
      ]
        .filter(Boolean)
        .join('\n')
  )
  if (generated.ok) {
    return { visualMode: 'code', sceneCode: generated.sceneCode }
  }

  onLog?.(`[motion] Scene ${sceneNum} fell back to procedural JSON after code validation failed`)
  const byId = new Map(
    assets.filter((a) => a.mode === 'json-fallback').map((a) => [a.asset.id, a.asset])
  )
  const requestedIds = [...new Set(shot.assetIds)]
  const missingIds = requestedIds.filter((id) => !byId.has(id))
  const fallbackAssets = missingIds.length
    ? await designProducerAssets(
        request,
        {
          title: shot.heading,
          idea: shot.action,
          language: 'en',
          shots: [{ ...shot, assetIds: missingIds }]
        },
        signal,
        projectDir ? { projectDir } : undefined
      )
    : undefined
  fallbackAssets?.forEach((a) => byId.set(a.id, a))
  const motion = await animateProducerShot({
    ...params,
    assets: requestedIds.flatMap((id) => (byId.has(id) ? [byId.get(id)!] : []))
  })
  return {
    visualMode: 'json-fallback',
    motion,
    ...(fallbackAssets?.length ? { fallbackAssets } : {})
  }
}

export async function reviseSceneCode(
  params: SceneCodeBaseParams & { previous: GeneratedSceneCode; feedback: readonly string[] }
): Promise<GeneratedSceneCode> {
  const { request, sceneIndex, previous, feedback, signal } = params
  const revised = await requestValidatedSceneCode(
    request,
    'revision',
    2,
    signal,
    (_attempt, violations, prevCode) =>
      [
        `Revise scene ${sceneIndex + 1} to address every item in feedback while keeping deterministic Three.js code and valid HUD/beats.`,
        ...(violations.length > 0 ? [`Previous revision failed: ${violations.join('; ')}`] : []),
        JSON.stringify({
          ...buildSceneContext(params),
          feedback,
          previous: { ...previous, code: (prevCode ?? previous.code).slice(0, MAX_PREV_CODE) }
        })
      ].join('\n')
  )
  if (!revised.ok) {
    throw new Error(SCENE_ERR, {
      cause: new Error(revised.violations.join('; ') || 'Scene revision failed validation')
    })
  }
  return revised.sceneCode
}
