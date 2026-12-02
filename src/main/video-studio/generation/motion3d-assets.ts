import * as z from 'zod'
import {
  camera,
  color,
  fraction,
  id,
  indexScenePlacements,
  placedInstanceId,
  placement,
  position,
  properties,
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
  roughness: fraction.optional(),
  metalness: fraction.optional()
})
const part = {
  id,
  parentId: id.optional(),
  position: position.optional(),
  rotation: rotation.optional(),
  pivot: position.optional()
}
const physical = { ...part, size, material, section: section.optional() }
const ComponentSchema = z.discriminatedUnion('shape', [
  z.strictObject({ ...part, shape: z.literal('group') }),
  z.strictObject({ ...physical, shape: z.enum(['box', 'sphere', 'cylinder']) }),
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

export const GeneratedSceneMotionSchema = z
  .strictObject({
    assets: z.array(placement).min(1).max(64),
    camera,
    world: world.optional(),
    tracks: z.array(track).min(1).max(64),
    beats: z
      .array(z.strictObject({ at: fraction, action: z.string().trim().min(1).max(240) }))
      .min(1)
      .max(12)
  })
  .superRefine(({ assets, camera, tracks, beats }, ctx) => {
    const addIssue = (path: (string | number)[], message: string) =>
      ctx.addIssue({ code: 'custom', path, message })
    if (camera.position.every((value, i) => value === camera.target[i])) {
      addIssue(['camera'], 'Camera position must differ from its look target')
    }
    if (camera.orthographicSize !== undefined && camera.fov !== undefined) {
      addIssue(['camera'], 'Camera cannot use both orthographicSize and fov')
    }
    const placed = indexScenePlacements(assets)
    assets.forEach((asset, i) => {
      const instanceId = placedInstanceId(asset)
      if (placed.instances.get(instanceId) !== asset) {
        addIssue(['assets', i], `Duplicate scene instance "${instanceId}"`)
      }
    })
    const lanes = new Set<string>()
    const active: { start: number; end: number }[] = []
    tracks.forEach(({ target, property, axis: trackAxis, keyframes }, i) => {
      let targetKey: string
      if (typeof target === 'string') {
        targetKey = target
      } else {
        const asset = resolveScenePlacement(placed, target)
        if (!asset) {
          const message =
            'instanceId' in target
              ? `Unknown scene instance "${target.instanceId}"`
              : asset === null
                ? `Ambiguous scene asset "${target.assetId}"; target an instanceId`
                : `Unknown scene asset "${target.assetId}"`
          addIssue(['tracks', i, 'target'], message)
          return
        }
        targetKey = `${placedInstanceId(asset)}/${target.componentId ?? ''}`
      }
      const needsComponent =
        property === 'bend' || property === 'opacity' || property === 'clipOffset'
      const validTarget =
        target === 'camera'
          ? property === 'position' ||
            property === 'target' ||
            (property === 'fov' && camera.orthographicSize === undefined)
          : target === 'keyLight'
            ? property === 'intensity'
            : property !== 'target' &&
              property !== 'fov' &&
              property !== 'intensity' &&
              (!needsComponent || target.componentId !== undefined)
      if (!validTarget) {
        addIssue(['tracks', i, 'target'], `Invalid target for ${property} lane`)
      }
      const vector =
        property === 'position' ||
        property === 'rotation' ||
        property === 'scale' ||
        property === 'target'
      if (vector !== (trackAxis !== undefined)) {
        addIssue(['tracks', i, 'axis'], `${property} ${vector ? 'requires' : 'cannot use'} an axis`)
      }
      const key = `${targetKey}:${property}:${trackAxis ?? ''}`
      if (lanes.has(key)) {
        addIssue(['tracks', i], `Duplicate motion lane "${key}"`)
      }
      lanes.add(key)
      let changes = false
      for (let j = 0; j < keyframes.length; j += 1) {
        const frame = keyframes[j]
        if (!properties[property].safeParse(frame.value).success) {
          addIssue(['tracks', i, 'keyframes', j, 'value'], `Value is out of range for ${property}`)
        }
        if (j > 0) {
          const previous = keyframes[j - 1]
          if (previous.at >= frame.at) {
            addIssue(['tracks', i, 'keyframes', j, 'at'], 'Keyframe times must increase strictly')
          } else if (previous.value !== frame.value) {
            changes = true
            if (typeof target === 'object') {
              active.push({ start: previous.at, end: frame.at })
            }
          }
        }
      }
      if (!changes) {
        addIssue(['tracks', i, 'keyframes'], 'Motion lane must change value')
      }
    })
    beats.forEach(({ at }, i) => {
      if (i > 0 && beats[i - 1].at >= at) {
        addIssue(['beats', i, 'at'], 'Beat times must increase strictly')
      }
      if (!active.some(({ start, end }) => at >= start && at <= end)) {
        addIssue(['beats', i, 'at'], 'A visible beat must overlap changing object motion')
      }
    })
  })
export type GeneratedSceneMotion = z.infer<typeof GeneratedSceneMotionSchema>

export const GENERATED_VIDEO_ASSET_GUIDE = `Each asset: {id,label,components:[{id,parentId?,shape,size?,material?,position?,rotation?,pivot?,bendAxis?,section?}]}. IDs are stable lower-case ASCII slugs, start with a letter, max 64 characters. Use at most 32 components per asset. Shape is box, sphere, cylinder, sheet or group. A group has descendants but no size, material, bendAxis or section. Other shapes require size:[width,height,depth] (0.001–20 units) and material:{color:"#rrggbb",roughness?,metalness?} (0–1). A sphere/cylinder may have elliptical dimensions; cylinder height is local Y. Sheet lies in local XY with physical thickness at most one quarter of its shorter side. bendAxis (sheet only) chooses x or y across the sheet (default x); positive bend curls toward local +Z starting from its negative edge. Position, rotation and pivot are optional [x,y,z] local vectors (default [0,0,0]); rotation is radians, pivot offsets the center of rotation from the component origin. Parent IDs refer to this asset's parts; no duplicates or cycles.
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
}

export function generatedVideoAssetPath(assetId: string): string {
  return `assets/generated/${id.parse(assetId)}.json`
}
