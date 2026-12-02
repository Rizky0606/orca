import * as z from 'zod'

export const id = z
  .string()
  .max(64)
  .regex(/^[a-z][a-z0-9]*(?:[-_][a-z0-9]+)*$/)
  .refine((value) => !/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/.test(value), 'Reserved ID')
export const axis = z.enum(['x', 'y', 'z'])
export const positionValue = z.number().min(-50).max(50)
export const rotationValue = z
  .number()
  .min(-4 * Math.PI)
  .max(4 * Math.PI)
export const scaleValue = z.number().min(0.01).max(10)
export const fov = z.number().min(16).max(80)
export const fraction = z.number().min(0).max(1)
export const position = z.tuple([positionValue, positionValue, positionValue])
export const rotation = z.tuple([rotationValue, rotationValue, rotationValue])
export const color = z.string().regex(/^#[0-9a-f]{6}$/i)
const clipOffset = z.number().min(-20).max(20)
const intensity = z.number().min(0).max(8)

export const section = z.strictObject({
  axis,
  offset: clipOffset.optional(),
  capComponentId: id.optional()
})
export const camera = z.strictObject({
  position,
  target: position,
  fov: fov.optional(),
  orthographicSize: z.number().min(0.1).max(100).optional()
})
const directionalLight = z.strictObject({
  color: color.optional(),
  intensity: intensity.optional(),
  position: position.optional()
})
export const world = z.strictObject({
  background: color.optional(),
  ground: z.strictObject({ color, height: positionValue.optional() }).optional(),
  lights: z
    .strictObject({
      key: directionalLight.optional(),
      rim: directionalLight.optional(),
      ambient: z
        .strictObject({
          color: color.optional(),
          groundColor: color.optional(),
          intensity: intensity.optional()
        })
        .optional()
    })
    .optional()
})

export const placement = z.strictObject({
  assetId: id,
  instanceId: id.optional(),
  position: position.optional(),
  rotation: rotation.optional(),
  scale: z.tuple([scaleValue, scaleValue, scaleValue]).optional()
})
export const objectTarget = z.union([
  z.strictObject({ assetId: id, componentId: id.optional() }),
  z.strictObject({ instanceId: id, componentId: id.optional() })
])

type Placement = z.infer<typeof placement>
type PlacementIndex = {
  instances: Map<string, Placement>
  models: Map<string, Placement | null>
}

export function placedInstanceId({ assetId, instanceId }: Placement): string {
  return instanceId ?? assetId
}

export function indexScenePlacements(placements: readonly Placement[]): PlacementIndex {
  const instances = new Map<string, Placement>()
  const models = new Map<string, Placement | null>()
  for (const placed of placements) {
    const { assetId } = placed
    instances.set(placedInstanceId(placed), placed)
    models.set(assetId, models.has(assetId) ? null : placed)
  }
  return { instances, models }
}

export function resolveScenePlacement(
  { instances, models }: PlacementIndex,
  target: z.infer<typeof objectTarget>
): Placement | null | undefined {
  return 'instanceId' in target ? instances.get(target.instanceId) : models.get(target.assetId)
}

export const properties = {
  position: positionValue,
  rotation: rotationValue,
  scale: scaleValue,
  bend: z.number().min(-Math.PI).max(Math.PI),
  opacity: fraction,
  target: positionValue,
  fov,
  intensity,
  clipOffset
}
export const track = z.strictObject({
  target: z.union([z.literal('camera'), z.literal('keyLight'), objectTarget]),
  property: z.object(properties).keyof(),
  axis: axis.optional(),
  keyframes: z
    .array(
      z.strictObject({
        at: fraction,
        value: z.number(),
        ease: z.enum(['linear', 'easeIn', 'easeOut', 'easeInOut']).optional()
      })
    )
    .min(2)
    .max(24)
})

export const GENERATED_SCENE_MOTION_GUIDE = `Each scene motion: {assets:[{assetId,instanceId?,position?,rotation?,scale?}],camera:{position,target,fov?,orthographicSize?},world?,tracks:[{target,property,axis?,keyframes:[{at,value,ease?}]}],beats:[{at,action}]}. Up to 64 placements share registered asset models. Each placement has a unique instanceId (defaults to assetId); use distinct instance IDs for repeats. Position/rotation/scale are [x,y,z].
Camera position and look target are required and distinct [x,y,z]. Use perspective fov 16–80 degrees (default 33) or orthographicSize 0.1–100 (vertical world-unit span), never both. Camera lanes use target:"camera" and property position, target or fov (perspective only).
Optional world: {background?,ground?:{color,height?},lights?:{key?,rim?,ambient?}}. Colors use "#rrggbb". Ground is horizontal at world height -50–50 (default 0). Key and rim accept {color?,intensity?,position?}; ambient accepts {color?,groundColor?,intensity?}. Light intensity is 0–8; key light can be keyed with target:"keyLight", property:"intensity". Omitted settings retain the studio defaults and an omitted background is transparent.
Object lanes use target:{instanceId,componentId?}, or legacy {assetId,componentId?} only when that model has one placement. Omitting componentId targets the instance root. Object properties are position, rotation, scale, bend (sheet only), opacity (physical component only), and clipOffset (physical component with a declared section only). Use axis x, y or z on position, rotation, scale and camera target lanes only.
Keyframe values are absolute: position/target ±50 units, rotation ±4π and bend ±π radians, scale 0.01–10, opacity 0–1, clipOffset ±20 local units. Use at most 64 distinct lanes, each with 2–24 strictly increasing times and a change in value. All at values are normalized from 0 (first scene frame) to 1 (last scene frame). First and last keyframe values hold outside their interval. Ease is linear (default), easeIn, easeOut or easeInOut, acting on the incoming segment. Include 1–12 strictly ordered beats during a changing object lane, not just camera or light motion; action describes what becomes visible. Keep the subject and its motion clear without relying on captions.`
