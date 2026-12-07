import * as z from 'zod'

const SLUG_RE = /^[a-z][a-z0-9]*(?:[-_][a-z0-9]+)*$/
const idSlug = z.string().max(64).regex(SLUG_RE)
const hexColor = z.string().regex(/^#[0-9a-f]{6}$/i)
const unitFraction = z.number().min(0).max(1)
const coord = z.number().min(-50).max(50)
const vec3 = z.tuple([coord, coord, coord])

export const OVERLAY_STYLES = ['default', 'editorial', 'selam', 'lab-hud'] as const
export type OverlayStyle = (typeof OVERLAY_STYLES)[number]

export const CALLOUT_TONES = ['neutral', 'warm', 'cool', 'accent', 'dark', 'teal', 'coral'] as const
export type CalloutTone = (typeof CALLOUT_TONES)[number]

export const BADGE_TONES = ['yellow', 'warm', 'cool', 'green', 'dark', 'teal', 'coral'] as const
export type BadgeTone = (typeof BADGE_TONES)[number]

export const WireframeEdgesSchema = z.union([
  z.boolean(),
  z.strictObject({
    color: hexColor.optional(),
    opacity: unitFraction.optional(),
    thresholdAngle: z.number().min(1).max(89).optional()
  })
])
export type WireframeEdgesConfig = z.infer<typeof WireframeEdgesSchema>

export const WorldGridSchema = z.strictObject({
  enabled: z.boolean().optional(),
  color: hexColor.optional(),
  opacity: unitFraction.optional(),
  cellSize: z.number().min(0.1).max(5).optional(),
  size: z.number().min(4).max(80).optional(),
  height: coord.optional()
})
export type WorldGridConfig = z.infer<typeof WorldGridSchema>

let autoEditorialSeq = 0

function sanitizeSlug(raw: unknown, prefix: string): string {
  if (typeof raw === 'string') {
    const trimmed = raw.trim()
    if (trimmed.length <= 64 && SLUG_RE.test(trimmed)) {
      return trimmed
    }
    const slug = trimmed
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 64)
    if (SLUG_RE.test(slug)) {
      return slug
    }
  }
  autoEditorialSeq = (autoEditorialSeq + 1) % 100_000
  return `${prefix}-${autoEditorialSeq}`
}

function clampNum(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

function normalizeScreenOffset(raw: unknown): unknown {
  if (!Array.isArray(raw) || raw.length !== 2) {
    return undefined
  }
  const [x, y] = raw
  if (
    typeof x !== 'number' ||
    typeof y !== 'number' ||
    !Number.isFinite(x) ||
    !Number.isFinite(y)
  ) {
    return undefined
  }
  const scale = (n: number) =>
    Math.abs(n) > 45 ? clampNum(Math.round((n / 10) * 10) / 10, -42, 42) : clampNum(n, -45, 45)
  return [scale(x), scale(y)]
}

function copyDefinedKeys(
  src: Record<string, unknown>,
  out: Record<string, unknown>,
  keys: readonly string[]
): void {
  for (const key of keys) {
    if (src[key] !== undefined) {
      out[key] = src[key]
    }
  }
}

const FLOW_OPT_KEYS = 'speed radius spread secondaryColor opacity shape startAt endAt'.split(' ')
const CALLOUT_OPT_KEYS = ['tone', 'startAt', 'endAt']
const CARD_OPT_KEYS =
  'animateFrom animateTo animateDecimals prefix unit tone dots footerLeft badge badgeTone startAt endAt'.split(
    ' '
  )

function normalizeFlowStreamInput(raw: unknown): unknown {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return raw
  }
  const src = raw as Record<string, unknown>
  const points = src.points ?? src.waypoints ?? src.path
  const rawCount = src.count ?? src.particleCount
  const count =
    typeof rawCount === 'number' && Number.isFinite(rawCount)
      ? clampNum(Math.round(rawCount), 1, 120)
      : 24
  const color =
    typeof src.color === 'string' && /^#[0-9a-f]{6}$/i.test(src.color) ? src.color : '#2dd4bf'
  const out: Record<string, unknown> = { id: sanitizeSlug(src.id, 'stream'), points, count, color }
  copyDefinedKeys(src, out, FLOW_OPT_KEYS)
  return out
}

function buildAnchorKey(
  rawKey: unknown,
  source: Record<string, unknown>
): Record<string, unknown> | undefined {
  if (typeof rawKey !== 'string' || !rawKey.trim()) {
    return undefined
  }
  const next: Record<string, unknown> = { anchorKey: sanitizeSlug(rawKey, 'anchor') }
  copyDefinedKeys(source, next, ['offset'])
  return next
}

function normalizeCalloutInput(raw: unknown): unknown {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return raw
  }
  const src = raw as Record<string, unknown>
  let anchor = src.anchor
  if (Array.isArray(anchor) && anchor.length === 3) {
    anchor = { position: anchor }
  } else if (typeof anchor === 'string' && anchor.trim()) {
    anchor = { anchorKey: sanitizeSlug(anchor, 'anchor') }
  } else if (anchor === undefined) {
    anchor = buildAnchorKey(src.anchorKey ?? src.part, src)
  } else if (anchor && typeof anchor === 'object' && !Array.isArray(anchor)) {
    const a = anchor as Record<string, unknown>
    const keyed = buildAnchorKey(
      a.anchorKey ?? (a.instanceId === undefined ? a.part : undefined),
      a
    )
    if (keyed) {
      anchor = keyed
    } else if (a.instanceId === undefined && typeof a.assetId === 'string') {
      const next: Record<string, unknown> = { instanceId: a.assetId }
      copyDefinedKeys(a, next, ['componentId', 'offset'])
      anchor = next
    }
  }
  const out: Record<string, unknown> = {
    id: sanitizeSlug(src.id, 'callout'),
    label: typeof src.label === 'string' ? src.label.trim().slice(0, 48) : src.label,
    anchor
  }
  const screenOffset = normalizeScreenOffset(src.screenOffset)
  if (screenOffset !== undefined) {
    out.screenOffset = screenOffset
  }
  copyDefinedKeys(src, out, CALLOUT_OPT_KEYS)
  return out
}

function normalizeDataCardInput(raw: unknown): unknown {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return raw
  }
  const src = raw as Record<string, unknown>
  const eyebrowRaw = src.eyebrow ?? src.title ?? src.label
  const valueRaw = src.value
  const value =
    typeof valueRaw === 'number' && Number.isFinite(valueRaw)
      ? String(valueRaw)
      : typeof valueRaw === 'string'
        ? valueRaw.trim().slice(0, 24)
        : valueRaw
  const out: Record<string, unknown> = {
    id: sanitizeSlug(src.id, 'card'),
    eyebrow: typeof eyebrowRaw === 'string' ? eyebrowRaw.trim().slice(0, 44) : eyebrowRaw,
    value
  }
  if (src.countUp && typeof src.countUp === 'object' && !Array.isArray(src.countUp)) {
    const cu = src.countUp as Record<string, unknown>
    if (typeof cu.from === 'number' && src.animateFrom === undefined) {
      out.animateFrom = cu.from
    }
    if (typeof cu.to === 'number' && src.animateTo === undefined) {
      out.animateTo = cu.to
    }
  }
  copyDefinedKeys(src, out, CARD_OPT_KEYS)
  return out
}

export const FlowStreamSchema = z.preprocess(
  normalizeFlowStreamInput,
  z
    .strictObject({
      id: idSlug,
      points: z.array(vec3).min(2).max(16),
      count: z.number().int().min(1).max(120),
      speed: z.number().min(0.05).max(4).optional(),
      radius: z.number().min(0.01).max(0.5).optional(),
      spread: z.number().min(0).max(1.5).optional(),
      color: hexColor,
      secondaryColor: hexColor.optional(),
      opacity: unitFraction.optional(),
      shape: z.enum(['sphere', 'box', 'ring']).optional(),
      startAt: unitFraction.optional(),
      endAt: unitFraction.optional()
    })
    .refine(
      ({ startAt, endAt }) => startAt === undefined || endAt === undefined || endAt > startAt,
      'Flow stream endAt must exceed startAt'
    )
)
export type FlowStream = z.infer<typeof FlowStreamSchema>

export const CalloutAnchorSchema = z.union([
  z.strictObject({ position: vec3 }),
  z.strictObject({
    instanceId: idSlug,
    componentId: idSlug.optional(),
    offset: vec3.optional()
  }),
  z.strictObject({
    anchorKey: idSlug,
    offset: vec3.optional()
  })
])

export const Callout3dSchema = z.preprocess(
  normalizeCalloutInput,
  z
    .strictObject({
      id: idSlug,
      label: z.string().trim().min(1).max(48),
      anchor: CalloutAnchorSchema,
      screenOffset: z.tuple([z.number().min(-45).max(45), z.number().min(-45).max(45)]).optional(),
      tone: z.enum(CALLOUT_TONES).optional(),
      startAt: unitFraction.optional(),
      endAt: unitFraction.optional()
    })
    .refine(
      ({ startAt, endAt }) => startAt === undefined || endAt === undefined || endAt > startAt,
      'Callout endAt must exceed startAt'
    )
)
export type Callout3d = z.infer<typeof Callout3dSchema>

export const DataCardSchema = z.preprocess(
  normalizeDataCardInput,
  z
    .strictObject({
      id: idSlug,
      eyebrow: z.string().trim().min(1).max(44),
      value: z.string().trim().min(1).max(24),
      animateFrom: z.number().min(-1_000_000).max(1_000_000).optional(),
      animateTo: z.number().min(-1_000_000).max(1_000_000).optional(),
      animateDecimals: z.number().int().min(0).max(2).optional(),
      prefix: z.string().max(8).optional(),
      unit: z.string().max(18).optional(),
      tone: z.enum(CALLOUT_TONES).optional(),
      dots: z
        .strictObject({
          count: z.number().int().min(1).max(20),
          filled: z.number().int().min(0).max(20).optional(),
          color: hexColor.optional()
        })
        .optional(),
      footerLeft: z.string().max(32).optional(),
      badge: z.string().max(24).optional(),
      badgeTone: z.enum(BADGE_TONES).optional(),
      startAt: unitFraction.optional(),
      endAt: unitFraction.optional()
    })
    .refine(
      ({ startAt, endAt }) => startAt === undefined || endAt === undefined || endAt > startAt,
      'Data card endAt must exceed startAt'
    )
)
export type DataCard = z.infer<typeof DataCardSchema>

export function validateCalloutAnchors(
  callouts: readonly Callout3d[] | undefined,
  instances: ReadonlyMap<string, { assetId: string }>,
  componentsByAsset: ReadonlyMap<string, ReadonlyMap<string, unknown>>
): void {
  for (const callout of callouts ?? []) {
    if (!('instanceId' in callout.anchor)) {
      continue
    }
    const targetPlacement = instances.get(callout.anchor.instanceId)
    if (!targetPlacement) {
      throw new Error(`Unknown callout instance "${callout.anchor.instanceId}"`)
    }
    if (
      callout.anchor.componentId &&
      !componentsByAsset.get(targetPlacement.assetId)?.has(callout.anchor.componentId)
    ) {
      throw new Error(
        `Unknown callout component "${callout.anchor.instanceId}/${callout.anchor.componentId}"`
      )
    }
  }
}
