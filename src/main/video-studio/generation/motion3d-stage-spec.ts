import * as z from 'zod'
import { WorldGridSchema } from './motion3d-editorial-spec'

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

export const CAMERA_PRESETS = [
  'dolly-in',
  'orbit',
  'rack-focus',
  'top-down-reveal',
  'pull-back'
] as const

export const LIGHTING_PRESETS = [
  'studio-warm',
  'cool-blue',
  'neon-night',
  'soft-pastel',
  'editorial-paper',
  'selam-ocean',
  'midnight-lab'
] as const

export const MATERIAL_PRESETS = ['glass', 'rubber', 'metal', 'matte', 'emissive'] as const

export const SHOT_TRANSITIONS = ['cut', 'fade', 'match-cut', 'wipe-object', 'push'] as const
export type ShotTransition = (typeof SHOT_TRANSITIONS)[number]

export const cameraPreset = z.strictObject({
  type: z.enum(CAMERA_PRESETS),
  amount: z.number().min(0.05).max(3).optional(),
  angleDegrees: z.number().min(-180).max(180).optional(),
  ease: z.enum(['linear', 'easeIn', 'easeOut', 'easeInOut']).optional()
})

export const section = z.strictObject({
  axis,
  offset: clipOffset.optional(),
  capComponentId: id.optional()
})
export const camera = z.strictObject({
  position,
  target: position,
  fov: fov.optional(),
  orthographicSize: z.number().min(0.1).max(100).optional(),
  preset: cameraPreset.optional()
})
const directionalLight = z.strictObject({
  color: color.optional(),
  intensity: intensity.optional(),
  position: position.optional()
})
export const world = z.strictObject({
  background: color.optional(),
  ground: z.strictObject({ color, height: positionValue.optional() }).optional(),
  grid: WorldGridSchema.optional(),
  lightingPreset: z.enum(LIGHTING_PRESETS).optional(),
  renderMode: z.enum(['standard', 'toon']).optional(),
  outlineColor: color.optional(),
  postProcess: z
    .strictObject({
      bloom: z.boolean().optional(),
      depthOfField: z.boolean().optional()
    })
    .optional(),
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

export const GENERATED_SCENE_MOTION_GUIDE = `Each scene motion: {assets:[{assetId,instanceId?,position?,rotation?,scale?}],camera:{position,target,fov?,orthographicSize?,preset?},world?,motionSpeed?,eyebrow?,brandTag?,overlayStyle?:"default"|"editorial"|"selam"|"lab-hud",flowStreams?,callouts?,dataCards?,tracks:[{target,property,axis?,keyframes:[{at,value,ease?}]}],beats:[{at,action}]}. Up to 64 placements share registered asset models. Each placement has a unique instanceId (defaults to assetId); use distinct instance IDs for repeats. Position/rotation/scale are [x,y,z].
Camera position and look target are required and distinct [x,y,z]. Use perspective fov 16–80 degrees (default 33) or orthographicSize 0.1–100 (vertical world-unit span), never both. Prefer camera.preset:{type:"dolly-in"|"orbit"|"rack-focus"|"top-down-reveal"|"pull-back",amount?,angleDegrees?,ease?} instead of manual camera keyframes when a standard move fits. Camera lanes use target:"camera" and property position, target or fov (perspective only).
Optional world: {background?,ground?:{color,height?},grid?:{enabled?,color?,opacity?,cellSize?,size?,height?},lightingPreset?:"studio-warm"|"cool-blue"|"neon-night"|"soft-pastel"|"editorial-paper"|"selam-ocean"|"midnight-lab",renderMode?:"standard"|"toon",outlineColor?,postProcess?:{bloom?,depthOfField?},lights?:{key?,rim?,ambient?}}. Colors use "#rrggbb". Ground is horizontal at world height -50–50 (default 0). Key and rim accept {color?,intensity?,position?}; ambient accepts {color?,groundColor?,intensity?}. Light intensity is 0–8; key light can be keyed with target:"keyLight", property:"intensity". Omitted settings inherit the project's Style Profile defaults. Optional motionSpeed (0.4–2.0) adjusts beat pacing.
Optional editorial explainers (ALL startAt/endAt values MUST be normalized 0..1 fractions, NEVER seconds):
- flowStreams (up to 12): [{id,points:[[x,y,z],...],count:1..120,color:"#rrggbb",secondaryColor?,speed?,radius?,spread?,opacity?,shape?:"sphere"|"box"|"ring",startAt?,endAt?}] (use exact keys "points" and "count", never "waypoints"/"particleCount"/"type").
- callouts (up to 12): [{id,label,anchor:{position:[x,y,z]}|{instanceId,componentId?,offset?},screenOffset?:[dx,dy],tone?:"neutral"|"warm"|"cool"|"accent"|"dark"|"teal"|"coral",startAt?,endAt?}] (screenOffset is percentage -45..45, NOT pixels).
- dataCards (up to 4): [{id,eyebrow,value:"string",animateFrom?,animateTo?,animateDecimals?,prefix?,unit?,tone?,dots?:{count,filled?,color?},footerLeft?,badge?,badgeTone?,startAt?,endAt?}] ("value" is always a string; use "eyebrow" + "animateFrom"/"animateTo", never "title"/"countUp").
- eyebrow (short uppercase kicker above heading), brandTag (optional pill), overlayStyle:"lab-hud" (Midnight Lab HUD), "selam", or "editorial".
Object lanes use target:{instanceId,componentId?}, or legacy {assetId,componentId?} only when that model has one placement. Omitting componentId targets the instance root. Object properties are position, rotation, scale, bend (sheet only), opacity (physical component only), and clipOffset (physical component with a declared section only). Use axis x, y or z on position, rotation, scale and camera target lanes only.
Keyframe values are absolute: position/target ±50 units, rotation ±4π and bend ±π radians, scale 0.01–10, opacity 0–1, clipOffset ±20 local units. Use at most 64 distinct lanes, each with 2–24 strictly increasing times and a change in value. All at values are normalized from 0 (first scene frame) to 1 (last scene frame). First and last keyframe values hold outside their interval. Ease is linear (default), easeIn, easeOut or easeInOut, acting on the incoming segment. Include 1–12 strictly ordered beats during a changing object lane, not just camera or light motion; action describes what becomes visible. Keep the subject and its motion clear without relying on captions.`

export function refineSceneMotionStructure(
  {
    assets,
    camera: cam,
    tracks,
    beats
  }: {
    assets: readonly Placement[]
    camera: z.infer<typeof camera>
    tracks: readonly z.infer<typeof track>[]
    beats: readonly { at: number; action: string }[]
  },
  ctx: z.RefinementCtx
): void {
  const addIssue = (path: (string | number)[], message: string) =>
    ctx.addIssue({ code: 'custom', path, message })
  if (cam.position.every((value, i) => value === cam.target[i])) {
    addIssue(['camera'], 'Camera position must differ from its look target')
  }
  if (cam.orthographicSize !== undefined && cam.fov !== undefined) {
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
          (property === 'fov' && cam.orthographicSize === undefined)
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
}
