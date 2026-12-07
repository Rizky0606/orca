import type { GeneratedShot } from './generate-producer-narration'
import type { GeneratedVideoAsset } from './motion3d-assets'
import {
  animateProducerShot,
  designProducerAssets,
  type ProducerScript,
  type VideoProducerRequest
} from './video-producer-planning'

export function clampShotLayout(shot: GeneratedShot): GeneratedShot {
  return {
    ...shot,
    heading: shot.heading.length > 44 ? `${shot.heading.slice(0, 41).trim()}…` : shot.heading,
    ...(shot.sceneCode
      ? {
          sceneCode: {
            ...shot.sceneCode,
            hud: {
              ...shot.sceneCode.hud,
              callouts: shot.sceneCode.hud.callouts?.slice(0, 2),
              dataCards: shot.sceneCode.hud.dataCards?.slice(0, 1)
            }
          }
        }
      : {}),
    ...(shot.motion
      ? {
          motion: {
            ...shot.motion,
            callouts: shot.motion.callouts?.slice(0, 2),
            dataCards: shot.motion.dataCards?.slice(0, 1)
          }
        }
      : {})
  }
}

export async function fallbackSceneToJson(params: {
  request: VideoProducerRequest
  shot: GeneratedShot
  jsonAssets: readonly GeneratedVideoAsset[]
  priorMotion?: GeneratedShot['motion']
  plan: ProducerScript
  projectDir?: string
  signal: AbortSignal
}): Promise<{ extraAssets: GeneratedVideoAsset[]; motion: NonNullable<GeneratedShot['motion']> }> {
  const { request, shot, jsonAssets, priorMotion, plan, projectDir, signal } = params
  const byId = new Map(jsonAssets.map((asset) => [asset.id, asset]))
  const requestedIds = [...new Set(shot.assetIds)]
  const missingIds = requestedIds.filter((id) => !byId.has(id))
  const extraAssets = missingIds.length
    ? await designProducerAssets(
        request,
        {
          title: shot.heading,
          idea: shot.action,
          language: plan.language,
          shots: [{ ...shot, assetIds: missingIds }]
        },
        signal,
        projectDir ? { projectDir } : undefined
      )
    : []
  for (const item of extraAssets) {
    byId.set(item.id, item)
  }
  const motion = await animateProducerShot({
    request,
    shot,
    assets: requestedIds.flatMap((id) => (byId.has(id) ? [byId.get(id)!] : [])),
    narrationSeconds: shot.audioSeconds,
    durationSeconds: shot.durationSeconds,
    captions: shot.captions,
    priorMotion,
    signal
  })
  return { extraAssets, motion }
}
