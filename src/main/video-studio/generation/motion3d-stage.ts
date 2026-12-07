import { escapeHtml } from '../video-studio-document-seeds'
import { generatedCodeAssetPath } from './motion3d-asset-coder'
import {
  GeneratedSceneMotionSchema,
  generatedVideoAssetPath,
  type GeneratedSceneMotion
} from './motion3d-assets'
import { CINEMA_KIT_SOURCE } from './motion3d-cinema-kit'
import type { Motion3dOpenMotionPreset } from './motion3d-openmotion-preset'
import {
  GeneratedSceneCodeSchema,
  generatedSceneCodePath,
  type GeneratedSceneCode
} from './motion3d-scene-coder'
import { STAGE_EDITORIAL_RUNTIME_SOURCE } from './motion3d-stage-editorial-runtime'
import { STAGE_HOST_RUNTIME_SOURCE } from './motion3d-stage-host-runtime'
import { STAGE_SCENE_SOURCE } from './motion3d-stage-scene'
import {
  indexScenePlacements,
  placedInstanceId,
  resolveScenePlacement
} from './motion3d-stage-spec'
import type { Motion3dVisualDefaults } from './motion3d-visual-style'

export type Motion3dStageShotInput = {
  start: number
  duration: number
  motion?: GeneratedSceneMotion | null
  sceneCode?: GeneratedSceneCode | null
  assetIds?: readonly string[]
  beatMotionSpeed?: number
}

export function buildGeneratedMotion3dStage(
  shots: readonly Motion3dStageShotInput[],
  preset?: Motion3dOpenMotionPreset,
  fps?: number,
  visualDefaults?: Motion3dVisualDefaults,
  codeAssetIds: readonly string[] = []
): string {
  if (fps !== undefined && (!Number.isInteger(fps) || fps < 1)) {
    throw new Error('Invalid procedural scene frame rate')
  }
  const codeSet = new Set(codeAssetIds)
  const codePaths = new Map<string, string>()
  for (const assetId of codeSet) {
    codePaths.set(assetId, `./${generatedCodeAssetPath(assetId)}`)
  }
  const paths = new Map<string, string>()
  const timedMotions = shots.map(
    ({ start, duration, motion, sceneCode, assetIds, beatMotionSpeed }, index) => {
      if (!Number.isFinite(start) || start < 0 || !Number.isFinite(duration) || duration <= 0) {
        throw new Error('Invalid procedural scene timing')
      }
      const first = fps === undefined ? start : Math.round(start * fps)
      const last =
        fps === undefined
          ? start + duration
          : Math.max(first, Math.round((start + duration) * fps) - 1)
      const span = fps === undefined ? duration : last - first
      if (sceneCode) {
        const parsedScene = GeneratedSceneCodeSchema.parse(sceneCode)
        for (const assetId of assetIds ?? []) {
          if (!codeSet.has(assetId) && !paths.has(assetId)) {
            paths.set(assetId, generatedVideoAssetPath(assetId))
          }
        }
        const callouts = parsedScene.hud.callouts?.length
          ? parsedScene.hud.callouts.map((c) => ({ ...c, label: escapeHtml(c.label) }))
          : undefined
        return {
          kind: 'code' as const,
          first,
          last,
          span,
          durationSeconds: duration,
          sceneModule: `./${generatedSceneCodePath(index)}`,
          ...(callouts ? { callouts } : {})
        }
      }
      if (!motion) {
        return { kind: 'none' as const, first, last, span, motion: null }
      }
      const { assets, camera, tracks, world, motionSpeed, flowStreams, callouts } =
        GeneratedSceneMotionSchema.parse(motion)
      for (const { assetId } of assets) {
        if (!paths.has(assetId)) {
          paths.set(assetId, generatedVideoAssetPath(assetId))
        }
      }
      const placed = indexScenePlacements(assets)
      const lanes = tracks.map(({ target, property, axis, keyframes }) => {
        const frames = keyframes.map((frame) => ({ ...frame }))
        if (fps !== undefined) {
          let count = 0
          for (const frame of frames) {
            frame.at = Math.round(frame.at * span)
            if (count > 0 && frames[count - 1]!.at === frame.at) {
              frames[count - 1] = frame
            } else {
              frames[count++] = frame
            }
          }
          frames.length = count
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
          keyframes: frames
        }
      })
      return {
        kind: 'json' as const,
        first,
        last,
        span,
        motionSpeed: (motionSpeed ?? beatMotionSpeed ?? 1) * (preset?.motionSpeed ?? 1),
        motion: {
          assets,
          camera,
          tracks: lanes,
          world,
          ...(flowStreams?.length ? { flowStreams } : {}),
          ...(callouts?.length
            ? { callouts: callouts.map((c) => ({ ...c, label: escapeHtml(c.label) })) }
            : {})
        }
      }
    }
  )
  const { cameraSweepDegrees = 0 } = preset ?? {}
  const defaultWorld = visualDefaults ?? null
  const draftMode = visualDefaults?.draftMode === true
  return `import * as THREE from './assets/vendor/three.module.min.js'

const canvas = document.getElementById('motion-stage')
const shots = ${JSON.stringify(timedMotions)}
const files = ${JSON.stringify([...paths])}
const codeFiles = ${JSON.stringify([...codePaths])}
const frameRate = ${fps ?? 'null'}
const aspect = canvas.width / canvas.height
const sweep = ${cameraSweepDegrees} * Math.PI / 180
const defaultWorld = ${JSON.stringify(defaultWorld)}
const draftMode = ${JSON.stringify(draftMode)}
const vertical = new THREE.Vector3(0, 1, 0)
const scene = new THREE.Scene()
let renderer
let activeView
let views
let latestTimestamp = window.__hfThreeTime ?? 0
let lastTimestamp

${CINEMA_KIT_SOURCE}
${STAGE_SCENE_SOURCE}
${STAGE_EDITORIAL_RUNTIME_SOURCE}
${STAGE_HOST_RUNTIME_SOURCE}

export const ready = (async () => {
  window.__hfSceneErrors = []
  const descriptors = new Map(await Promise.all(files.map(async ([id, path]) => {
    const response = await fetch(new URL(path, import.meta.url), { mode: 'same-origin', redirect: 'error' })
    if (!response.ok) throw new Error('Cannot load procedural asset: ' + path)
    const asset = await response.json()
    if (asset.id !== id) throw new Error('Procedural asset ID mismatch: ' + path)
    return [id, asset]
  })))
  const hasThreeDShots = shots.some((s) => s.kind === 'code' || Boolean(s.motion))
  if (descriptors.size || codeFiles.length || hasThreeDShots) {
    renderer = setupRenderer()
    setWorld(defaultWorld)
  }
  const kit = createCinemaKit()
  const assetFactories = {}
  for (const [id, descriptor] of descriptors.entries()) {
    assetFactories[id] = () => {
      const built = buildAsset(descriptor, { assetId: id }, undefined, [], defaultWorld)
      return {
        root: built.root,
        parts: Object.fromEntries([...built.parts].map(([k, v]) => [k, v.object]))
      }
    }
  }
  for (const [id, path] of codeFiles) {
    try {
      const mod = await import(new URL(path, import.meta.url).href)
      if (typeof mod.createAsset !== 'function') {
        throw new Error('Missing export createAsset(THREE, kit)')
      }
      const factory = () => {
        try {
          return validateBuiltAsset(id, mod.createAsset(THREE, kit))
        } catch (err) {
          const msg = errorMessage(err)
          throw new Error(msg.startsWith('asset:') ? msg : 'asset:' + id + ': ' + msg)
        }
      }
      factory()
      assetFactories[id] = factory
    } catch (err) {
      const msg = errorMessage(err)
      recordSceneError(msg.startsWith('asset:') ? msg : 'asset:' + id + ': ' + msg)
    }
  }
  if (window.__hfSceneErrors.length > 0) {
    throw new Error(window.__hfSceneErrors[0])
  }
  views = await Promise.all(shots.map(async (shot, index) => {
    if (shot.kind === 'code') {
      const sceneTag = 'scene-' + (index + 1)
      try {
        const mod = await import(new URL(shot.sceneModule, import.meta.url).href)
        if (typeof mod.createScene !== 'function') {
          throw new Error('Missing export createScene(THREE, kit, assets)')
        }
        const camera = new THREE.PerspectiveCamera(36, aspect, 0.05, 250)
        const built = mod.createScene(THREE, kit, assetFactories)
        if (!built || !(built.root instanceof THREE.Object3D)) {
          throw new Error('createScene must return { root: THREE.Object3D, update }')
        }
        if (typeof built.update !== 'function') {
          throw new Error('createScene must return update(localSeconds, progress, camera)')
        }
        const dur = shot.durationSeconds
        for (const [sec, p] of [[0, 0], [dur * 0.5, 0.5], [dur, 1]]) {
          built.update(sec, p, camera)
          if (
            !Number.isFinite(camera.position.x) ||
            !Number.isFinite(camera.position.y) ||
            !Number.isFinite(camera.position.z)
          ) {
            throw new Error('Non-finite camera.position at progress ' + p)
          }
        }
        return {
          kind: 'code',
          root: built.root,
          camera,
          world: defaultWorld,
          anchors: built.anchors ?? {},
          callouts: shot.callouts,
          update(localSeconds, progress) {
            built.update(localSeconds, progress, camera)
          }
        }
      } catch (err) {
        const msg = errorMessage(err)
        recordSceneError(msg.startsWith('asset:') || /^scene-\\d+:/.test(msg) ? msg : sceneTag + ': ' + msg)
        return null
      }
    }
    return shot.motion ? buildView(shot.motion, shot.motionSpeed, descriptors) : null
  }))
  if (window.__hfSceneErrors.length > 0) {
    throw new Error(window.__hfSceneErrors[0])
  }
  renderAt(latestTimestamp)
})()

window.addEventListener('hf-seek', ({ detail }) => renderAt(detail.time))
`
}
