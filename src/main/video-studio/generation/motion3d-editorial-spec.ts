import * as z from 'zod'

const idSlug = z
  .string()
  .max(64)
  .regex(/^[a-z][a-z0-9]*(?:[-_][a-z0-9]+)*$/)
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

export const FlowStreamSchema = z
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
export type FlowStream = z.infer<typeof FlowStreamSchema>

export const CalloutAnchorSchema = z.union([
  z.strictObject({ position: vec3 }),
  z.strictObject({
    instanceId: idSlug,
    componentId: idSlug.optional(),
    offset: vec3.optional()
  })
])

export const Callout3dSchema = z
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
export type Callout3d = z.infer<typeof Callout3dSchema>

export const DataCardSchema = z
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
