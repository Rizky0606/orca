import * as z from 'zod'
import { AUDIO_MOODS, SfxCueSchema } from './motion3d-audio-library'
import {
  Callout3dSchema,
  DataCardSchema,
  FlowStreamSchema,
  OVERLAY_STYLES,
  validateCalloutAnchors,
  WireframeEdgesSchema
} from './motion3d-editorial-spec'
import {
  camera,
  color,
  fraction,
  id,
  indexScenePlacements,
  MATERIAL_PRESETS,
  placement,
  position,
  refineSceneMotionStructure,
  resolveScenePlacement,
  rotation,
  section,
  track,
  world
} from './motion3d-stage-spec'

export { GENERATED_SCENE_MOTION_GUIDE } from './motion3d-stage-spec'

const dimension = z.number().min(0.001).max(20)
const size = z.tuple([dimension, dimension, dimension])
const material = z.strictObject({
  color,
  preset: z.enum(MATERIAL_PRESETS).optional(),
  roughness: fraction.optional(),
  metalness: fraction.optional(),
  opacity: fraction.optional(),
  emissiveIntensity: z.number().min(0).max(4).optional(),
  toon: z.boolean().optional(),
  wireframeEdges: WireframeEdgesSchema.optional()
})
const part = {
  id,
  parentId: id.optional(),
  position: position.optional(),
  rotation: rotation.optional(),
  pivot: position.optional()
}
const physical = { ...part, size, material, section: section.optional() }
const lathePoint = z.tuple([z.number().min(0).max(1), z.number().min(-0.5).max(0.5)])
const extrudePoint = z.tuple([z.number().min(-0.5).max(0.5), z.number().min(-0.5).max(0.5)])

const ComponentSchema = z.discriminatedUnion('shape', [
  z.strictObject({ ...part, shape: z.literal('group') }),
  z.strictObject({ ...physical, shape: z.enum(['box', 'sphere', 'cylinder', 'capsule', 'cone']) }),
  z.strictObject({
    ...physical,
    shape: z.literal('torus'),
    tubeRatio: z.number().min(0.05).max(0.45).optional()
  }),
  z.strictObject({
    ...physical,
    shape: z.literal('roundedBox'),
    radius: z.number().min(0.01).max(0.45).optional()
  }),
  z.strictObject({
    ...physical,
    shape: z.literal('lathe'),
    profile: z.array(lathePoint).min(2).max(24)
  }),
  z.strictObject({
    ...physical,
    shape: z.literal('extrude'),
    points: z.array(extrudePoint).min(3).max(24),
    bevel: z.boolean().optional()
  }),
  z.strictObject({
    ...physical,
    shape: z.literal('sheet'),
    bendAxis: z.enum(['x', 'y']).optional()
  })
])

export const GeneratedVideoAssetSchema = z
  .strictObject({
    id,
    label: z.string().trim().min(1).max(120),
    components: z.array(ComponentSchema).min(1).max(32)
  })
  .superRefine(({ components }, ctx) => {
    const byId = new Map(components.map((component) => [component.id, component]))
    const withGeometry = new Set<string>()
    components.forEach((component, index) => {
      const issue = (message: string) =>
        ctx.addIssue({ code: 'custom', path: ['components', index], message })
      if (byId.get(component.id) !== component) {
        issue(`Duplicate component ID "${component.id}"`)
      }
      if (
        component.shape === 'sheet' &&
        component.size[2] > Math.min(component.size[0], component.size[1]) / 4
      ) {
        issue('A sheet thickness must be at most one quarter of its width or height')
      }
      if (component.shape !== 'group' && component.section?.capComponentId) {
        const cap = byId.get(component.section.capComponentId)
        if (!cap || cap.parentId !== component.id || cap.shape === 'group') {
          issue('Section cap must be a direct physical child component')
        }
      }
      const chain = new Set([component.id])
      for (let parent = component.parentId; parent; parent = byId.get(parent)?.parentId) {
        if (chain.has(parent)) {
          issue(`Component hierarchy cycle involving "${parent}"`)
          return
        }
        if (!byId.has(parent)) {
          issue(`Unknown parent component "${parent}"`)
          return
        }
        chain.add(parent)
      }
      if (component.shape !== 'group') {
        for (const ancestor of chain) {
          withGeometry.add(ancestor)
        }
      }
    })
    components.forEach((component, index) => {
      if (component.shape === 'group' && !withGeometry.has(component.id)) {
        ctx.addIssue({
          code: 'custom',
          path: ['components', index],
          message: `Group "${component.id}" must contain geometry`
        })
      }
    })
  })
export type GeneratedVideoAsset = z.infer<typeof GeneratedVideoAssetSchema>

function unwrapSingleSceneMotion(raw: unknown): unknown {
  if (Array.isArray(raw) && raw.length === 1 && raw[0] && typeof raw[0] === 'object') {
    return raw[0]
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return raw
  }
  const obj = raw as Record<string, unknown>
  if (obj.assets !== undefined || obj.camera !== undefined) {
    return raw
  }
  if (
    Array.isArray(obj.scenes) &&
    obj.scenes.length > 0 &&
    obj.scenes[0] &&
    typeof obj.scenes[0] === 'object'
  ) {
    return obj.scenes[0]
  }
  if (obj.scene && typeof obj.scene === 'object' && !Array.isArray(obj.scene)) {
    return obj.scene
  }
  if (obj.motion && typeof obj.motion === 'object' && !Array.isArray(obj.motion)) {
    return obj.motion
  }
  return raw
}

export const GeneratedSceneMotionSchema = z.preprocess(
  unwrapSingleSceneMotion,
  z
    .strictObject({
      assets: z.array(placement).min(1).max(64),
      camera,
      world: world.optional(),
      motionSpeed: z.number().min(0.4).max(2).optional(),
      musicMood: z.enum(AUDIO_MOODS).optional(),
      sfxCues: z.array(SfxCueSchema).max(8).optional(),
      emphasisWords: z.array(z.string().trim().min(1).max(40)).max(6).optional(),
      eyebrow: z.string().trim().min(1).max(60).optional(),
      brandTag: z.string().trim().min(1).max(28).optional(),
      overlayStyle: z.enum(OVERLAY_STYLES).optional(),
      flowStreams: z.array(FlowStreamSchema).max(12).optional(),
      callouts: z.array(Callout3dSchema).max(12).optional(),
      dataCards: z.array(DataCardSchema).max(4).optional(),
      tracks: z.array(track).min(1).max(64),
      beats: z
        .array(z.strictObject({ at: fraction, action: z.string().trim().min(1).max(240) }))
        .min(1)
        .max(12)
    })
    .superRefine(refineSceneMotionStructure)
)
export type GeneratedSceneMotion = z.infer<typeof GeneratedSceneMotionSchema>

export const GENERATED_VIDEO_ASSET_GUIDE = `Each asset: {id,label,components:[{id,parentId?,shape,size?,material?,position?,rotation?,pivot?,bendAxis?,tubeRatio?,radius?,profile?,points?,bevel?,section?}]}. IDs are stable lower-case ASCII slugs, start with a letter, max 64 characters. Use at most 32 components per asset. Shape is box, sphere, cylinder, capsule, cone, torus, roundedBox, lathe, extrude, sheet or group. Reusable built-in library IDs (mascot, table, cup, ball, lamp) may be referenced directly without redefining. A group has descendants but no size, material, bendAxis or section. Other shapes require size:[width,height,depth] (0.001–20 units) and material:{color:"#rrggbb",preset?:"glass"|"rubber"|"metal"|"matte"|"emissive",roughness?,metalness?,opacity?,emissiveIntensity?,toon?}. torus accepts optional tubeRatio (0.05–0.45); roundedBox accepts optional radius (0.01–0.45); lathe requires profile:[[r,y],...] (2–24 points, r in 0–1, y in -0.5–0.5) for bottles/cups/vases; extrude requires points:[[x,y],...] (3–24 2D vertices in -0.5–0.5) with optional bevel. A sphere/cylinder/capsule/cone may have elliptical dimensions; cylinder/capsule/cone height is local Y. Sheet lies in local XY with physical thickness at most one quarter of its shorter side. bendAxis (sheet only) chooses x or y across the sheet (default x); positive bend curls toward local +Z starting from its negative edge. Position, rotation and pivot are optional [x,y,z] local vectors (default [0,0,0]); rotation is radians, pivot offsets the center of rotation from the component origin. Parent IDs refer to this asset's parts; no duplicates or cycles.
For a cutaway, opt in on a physical component with section:{axis:"x"|"y"|"z",offset?,capComponentId?}. The local plane clips only that component's surface, keeping coordinates at or above the offset (−20 to 20, default 0), and follows instance/component transforms. An optional cap must be a direct physical child, authored at local zero on the clipping axis; its assembly moves with the plane and is not clipped by it. Use a matching thin part for a cross-section, or leave the cap out to reveal detailed geometry behind the cut. No URLs, file paths, or code.`

export function assetIndex(
  assets: readonly GeneratedVideoAsset[]
): Map<string, GeneratedVideoAsset> {
  if (assets.length > 32) {
    throw new Error('A generation can contain at most 32 assets')
  }
  const indexed = new Map<string, GeneratedVideoAsset>()
  for (const raw of assets) {
    const asset = GeneratedVideoAssetSchema.parse(raw)
    if (indexed.has(asset.id)) {
      throw new Error(`Duplicate generated asset ID "${asset.id}"`)
    }
    indexed.set(asset.id, asset)
  }
  return indexed
}

export function validateGeneratedSceneMotion(
  motion: GeneratedSceneMotion,
  assets: readonly GeneratedVideoAsset[]
): void {
  const parsed = GeneratedSceneMotionSchema.parse(motion)
  const indexed = assetIndex(assets)
  const placed = indexScenePlacements(parsed.assets)
  const components = new Map<string, Map<string, GeneratedVideoAsset['components'][number]>>()
  for (const { assetId } of parsed.assets) {
    if (components.has(assetId)) {
      continue
    }
    const asset = indexed.get(assetId)
    if (!asset) {
      throw new Error(`Unknown generated asset "${assetId}"`)
    }
    components.set(assetId, new Map(asset.components.map((component) => [component.id, component])))
  }
  for (const { target, property } of parsed.tracks) {
    if (typeof target === 'string' || target.componentId === undefined) {
      continue
    }
    // The scene schema already resolved this target; inspect the registered model for its part.
    const { assetId } = resolveScenePlacement(placed, target)!
    const component = components.get(assetId)?.get(target.componentId)
    if (!component) {
      const instanceId = 'instanceId' in target ? target.instanceId : assetId
      throw new Error(`Unknown component "${instanceId}/${target.componentId}"`)
    }
    if (property === 'bend' && component.shape !== 'sheet') {
      throw new Error('A bend lane must target a sheet component')
    }
    if (property === 'opacity' && component.shape === 'group') {
      throw new Error('An opacity lane must target a physical component, not a group')
    }
    if (property === 'clipOffset' && (component.shape === 'group' || !component.section)) {
      throw new Error('A clipOffset lane must target a physical component with a section')
    }
  }
  validateCalloutAnchors(parsed.callouts, placed.instances, components)
}

export function generatedVideoAssetPath(assetId: string): string {
  return `assets/generated/${id.parse(assetId)}.json`
}
