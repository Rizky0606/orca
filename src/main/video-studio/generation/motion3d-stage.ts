import {
  GeneratedSceneMotionSchema,
  generatedVideoAssetPath,
  type GeneratedSceneMotion
} from './motion3d-assets'
import type { Motion3dOpenMotionPreset } from './motion3d-openmotion-preset'
import { STAGE_SCENE_SOURCE } from './motion3d-stage-scene'
import {
  indexScenePlacements,
  placedInstanceId,
  resolveScenePlacement
} from './motion3d-stage-spec'

export function buildGeneratedMotion3dStage(
  shots: readonly { start: number; duration: number; motion: GeneratedSceneMotion | null }[],
  preset?: Motion3dOpenMotionPreset,
  fps?: number
): string {
  if (fps !== undefined && (!Number.isInteger(fps) || fps < 1)) {
    throw new Error('Invalid procedural scene frame rate')
  }
  const paths = new Map<string, string>()
  const timedMotions = shots.map(({ start, duration, motion }) => {
    if (!Number.isFinite(start) || start < 0 || !Number.isFinite(duration) || duration <= 0) {
      throw new Error('Invalid procedural scene timing')
    }
    const first = fps === undefined ? start : Math.round(start * fps)
    const last =
      fps === undefined
        ? start + duration
        : Math.max(first, Math.round((start + duration) * fps) - 1)
    const span = fps === undefined ? duration : last - first
    if (!motion) {
      return { first, last, span, motion: null }
    }
    const { assets, camera, tracks, world } = GeneratedSceneMotionSchema.parse(motion)
    for (const { assetId } of assets) {
      if (!paths.has(assetId)) {
        paths.set(assetId, generatedVideoAssetPath(assetId))
      }
    }
    const placed = indexScenePlacements(assets)
    const lanes = tracks.map(({ target, property, axis, keyframes }) => {
      if (fps !== undefined) {
        // The last keyframe wins when several authored times land on the same frame.
        let count = 0
        for (const frame of keyframes) {
          frame.at = Math.round(frame.at * span)
          if (count > 0 && keyframes[count - 1].at === frame.at) {
            keyframes[count - 1] = frame
          } else {
            keyframes[count++] = frame
          }
        }
        keyframes.length = count
      }
      return {
        target:
          typeof target === 'string'
            ? target
            : {
                instanceId: placedInstanceId(resolveScenePlacement(placed, target)!),
                componentId: target.componentId
              },
        property,
        axis,
        keyframes
      }
    })
    return { first, last, span, motion: { assets, camera, tracks: lanes, world } }
  })
  const { cameraSweepDegrees = 0, motionSpeed = 1 } = preset ?? {}
  return `import * as THREE from './assets/vendor/three.module.min.js'

const canvas = document.getElementById('motion-stage')
const shots = ${JSON.stringify(timedMotions)}
const files = ${JSON.stringify([...paths])}
const frameRate = ${fps ?? 'null'}
const aspect = canvas.width / canvas.height
const sweep = ${cameraSweepDegrees} * Math.PI / 180
const motionSpeed = ${motionSpeed}
const vertical = new THREE.Vector3(0, 1, 0)
const scene = new THREE.Scene()
let renderer
let activeView
let views
let latestTimestamp = window.__hfThreeTime ?? 0
let lastTimestamp

${STAGE_SCENE_SOURCE}

function trackSetter(target, property, axis, assets, cameraPosition, cameraTarget, camera) {
  if (target === 'camera') {
    if (property === 'fov') {
      return (value) => {
        if (camera.fov !== value) {
          camera.fov = value
          camera.updateProjectionMatrix()
        }
      }
    }
    const vector = property === 'position' ? cameraPosition : cameraTarget
    return (value) => { vector[axis] = value }
  }
  if (target === 'keyLight') return (value) => { keyLight.intensity = value }
  const asset = assets.get(target.instanceId)
  const part = target.componentId ? asset.parts.get(target.componentId) : undefined
  if (target.componentId && !part) {
    throw new Error('Missing procedural component: ' + target.instanceId + '/' + target.componentId)
  }
  if (property === 'bend') {
    if (!part?.bend) throw new Error('A bend lane must target a sheet component')
    return part.bend
  }
  if (property === 'clipOffset') {
    if (!part?.section) throw new Error('A clipOffset lane must target a physical component with a section')
    return part.section.setOffset
  }
  if (property === 'opacity') {
    const mesh = part?.mesh
    if (!mesh) throw new Error('An opacity lane must target a physical component')
    return (value) => {
      const transparent = value < 1
      if (mesh.material.transparent !== transparent) {
        mesh.material.transparent = transparent
        mesh.material.depthWrite = !transparent
        mesh.material.needsUpdate = true
      }
      mesh.material.opacity = value
      mesh.visible = value > 0
      mesh.castShadow = !transparent
    }
  }
  const object = part ? part.object : asset.root
  const offset = part && property === 'position' ? part.pivot['xyz'.indexOf(axis)] : 0
  return (value) => { object[property][axis] = value + offset }
}

function sample(keyframes, progress) {
  if (progress <= keyframes[0].at) return keyframes[0].value
  for (let i = 1; i < keyframes.length; i += 1) {
    const next = keyframes[i]
    if (progress > next.at) continue
    const previous = keyframes[i - 1]
    if (previous.value === next.value) return next.value
    let t = ((progress - previous.at) / (next.at - previous.at)) ** (1 / motionSpeed)
    if (next.ease === 'easeIn') t *= t
    if (next.ease === 'easeOut') t = 1 - (1 - t) ** 2
    if (next.ease === 'easeInOut') t = t * t * (3 - 2 * t)
    return THREE.MathUtils.lerp(previous.value, next.value, t)
  }
  return keyframes[keyframes.length - 1].value
}

function buildView({ assets: placements, camera: framing, tracks, world }, descriptors) {
  const root = new THREE.Group()
  const animated = new Map()
  for (const { target, property } of tracks) {
    if (property !== 'bend' && property !== 'opacity') continue
    const { instanceId, componentId } = target
    if (!animated.has(instanceId)) animated.set(instanceId, new Map())
    const parts = animated.get(instanceId)
    if (!parts.has(componentId)) parts.set(componentId, new Set())
    parts.get(componentId).add(property)
  }
  const assets = new Map()
  const updateSections = []
  for (const placement of placements) {
    const { assetId, instanceId = assetId } = placement
    const asset = buildAsset(descriptors.get(assetId), placement, animated.get(instanceId), updateSections)
    assets.set(instanceId, asset)
    root.add(asset.root)
  }
  const halfHeight = framing.orthographicSize / 2
  const camera = framing.orthographicSize === undefined
    ? new THREE.PerspectiveCamera(framing.fov ?? 33, aspect, 0.05, 250)
    : new THREE.OrthographicCamera(-halfHeight * aspect, halfHeight * aspect, halfHeight, -halfHeight, 0.05, 250)
  const cameraPosition = new THREE.Vector3(...framing.position)
  const cameraTarget = new THREE.Vector3(...framing.target)
  const lanes = tracks.map(({ target, property, axis, keyframes }) => ({
    set: trackSetter(target, property, axis, assets, cameraPosition, cameraTarget, camera), keyframes
  }))
  return {
    root, camera, world,
    update(cursor, progress) {
      for (const { set, keyframes } of lanes) set(sample(keyframes, cursor))
      for (const updateSection of updateSections) updateSection()
      camera.position.copy(cameraPosition)
      if (sweep !== 0) {
        camera.position.sub(cameraTarget).applyAxisAngle(vertical, sweep * (progress - 0.5)).add(cameraTarget)
      }
      camera.lookAt(cameraTarget)
    }
  }
}

export function renderAt(timestamp) {
  if (!Number.isFinite(timestamp)) return
  latestTimestamp = timestamp
  const time = frameRate === null ? timestamp : Math.round(timestamp * frameRate)
  if (!views || time === lastTimestamp) return
  lastTimestamp = time
  const index = shots.findLastIndex(({ first }) => first <= time)
  const shot = shots[index]
  const view = shot && time <= shot.last ? views[index] : null
  if (activeView !== view) {
    if (activeView) scene.remove(activeView.root)
    if (view) {
      scene.add(view.root)
      setWorld(view.world)
    }
    activeView = view
  }
  canvas.style.visibility = view ? 'visible' : 'hidden'
  if (!view) return
  const localTime = time - shot.first
  const progress = shot.span === 0 ? 0 : THREE.MathUtils.clamp(localTime / shot.span, 0, 1)
  view.update(frameRate === null ? progress : localTime, progress)
  renderer.render(scene, view.camera)
}

export const ready = (async () => {
  const descriptors = new Map(await Promise.all(files.map(async ([id, path]) => {
    const response = await fetch(new URL(path, import.meta.url), { mode: 'same-origin', redirect: 'error' })
    if (!response.ok) throw new Error('Cannot load procedural asset: ' + path)
    const asset = await response.json()
    if (asset.id !== id) throw new Error('Procedural asset ID mismatch: ' + path)
    return [id, asset]
  })))
  if (descriptors.size) renderer = setupRenderer()
  views = shots.map(({ motion }) => motion ? buildView(motion, descriptors) : null)
  renderAt(latestTimestamp)
})()

window.addEventListener('hf-seek', ({ detail }) => renderAt(detail.time))
`
}
