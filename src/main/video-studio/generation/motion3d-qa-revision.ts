import type { VideoStudioProject } from '../../../shared/video-studio/video-studio-project'
import type {
  VideoEngineProcessDeps,
  VideoRenderEngineAdapter
} from '../engines/video-render-engine'
import type { VideoStudioLockCoordinator } from '../video-studio-locks'
import type { VideoStudioTransactionCoordinator } from '../video-studio-transactions'
import type { GeneratedShot } from './generate-producer-narration'
import {
  generatedCodeAssetPath,
  reviseCodeAsset,
  type GeneratedMotionAsset
} from './motion3d-asset-coder'
import type { GeneratedVideoAsset } from './motion3d-assets'
import { emitSandboxedAssetModule, emitSandboxedSceneModule } from './motion3d-code-sandbox'
import { buildMotion3dComposition } from './motion3d-composition'
import type { VerifiedProducerComposition } from './motion3d-composition-stage'
import type { Motion3dOpenMotionPreset } from './motion3d-openmotion-preset'
import { splitMotionAssets } from './motion3d-staged-assets'
import type { Motion3dResearchDraft } from './motion3d-research-draft'
import { motion3dReviewScenes } from './motion3d-review-scenes'
import { generatedSceneCodePath, reviseSceneCode } from './motion3d-scene-coder'
import type { Motion3dVisualDefaults } from './motion3d-visual-style'
import { applyGeneratedMotionRevision } from './revise-generated-motion'
import {
  animateProducerShot,
  type ProducerScript,
  type VideoProducerRequest
} from './video-producer-planning'
import type { CreativeReviewResult } from './video-studio-creative-qa'

const ASSET_GEOMETRY_FINDING_RE =
  /\b(?:broken|disconnected|floating|detached|unconnected|deformed|clipped|intersecting|piercing|geometry|mesh)\b/i

export function createMotion3dRevisionHandler(params: {
  project: VideoStudioProject
  projectDir: string
  shots: GeneratedShot[]
  assets: readonly GeneratedMotionAsset[]
  fallbackAssets?: readonly GeneratedVideoAsset[]
  plan?: ProducerScript
  language: ProducerScript['language']
  preset?: Motion3dOpenMotionPreset
  visualDefaults?: Motion3dVisualDefaults
  request: VideoProducerRequest
  adapter: VideoRenderEngineAdapter
  deps: VideoEngineProcessDeps
  locks: VideoStudioLockCoordinator
  tx: VideoStudioTransactionCoordinator
  research: Motion3dResearchDraft | null
  signal: AbortSignal
}) {
  const {
    project,
    projectDir,
    shots,
    assets,
    fallbackAssets,
    plan,
    language,
    preset,
    visualDefaults,
    request,
    adapter,
    deps,
    locks,
    tx,
    research,
    signal
  } = params
  const currentShots = [...shots]
  const currentAssets = [...assets]
  const effectivePlan: ProducerScript = plan ?? {
    title: project.title,
    idea: project.prompt || project.title,
    language,
    shots: currentShots
  }
  return async (
    revision: string,
    findings: CreativeReviewResult['findings']
  ): Promise<VerifiedProducerComposition | null> => {
    let revised = false
    const nextShots = [...currentShots]
    const nextAssets = [...currentAssets]
    const extraFiles: { relativePath: string; content: string }[] = []
    const revisedAssetIds = new Set<string>()
    const affected = new Set(findings.map(({ sceneId }) => sceneId))
    for (const [index, shot] of currentShots.entries()) {
      const feedback = findings.filter(({ sceneId }) => sceneId === `scene-${index + 1}`)
      if (!feedback.length) {
        continue
      }
      const feedbackMessages = feedback.map(({ atSeconds, message }) => `${atSeconds}s: ${message}`)
      if (shot.visualMode !== 'json-fallback' && shot.sceneCode) {
        if (feedback.some(({ message }) => ASSET_GEOMETRY_FINDING_RE.test(message))) {
          for (const assetId of shot.assetIds) {
            if (
              revisedAssetIds.has(assetId) ||
              currentShots.some(
                (other, otherIndex) =>
                  other.assetIds.includes(assetId) && !affected.has(`scene-${otherIndex + 1}`)
              )
            ) {
              continue
            }
            const assetIndex = nextAssets.findIndex(
              (item) => item.mode === 'code' && item.id === assetId
            )
            const targetAsset = assetIndex === -1 ? undefined : nextAssets[assetIndex]
            if (!targetAsset || targetAsset.mode !== 'code') {
              continue
            }
            const revisedAsset = await reviseCodeAsset({
              request,
              asset: targetAsset,
              plan: effectivePlan,
              errorDetail: feedbackMessages.join('; '),
              signal
            })
            nextAssets[assetIndex] = revisedAsset
            revisedAssetIds.add(assetId)
            extraFiles.push({
              relativePath: generatedCodeAssetPath(revisedAsset.id),
              content: emitSandboxedAssetModule(revisedAsset.id, revisedAsset.code)
            })
          }
        }
        const revisedSceneCode = await reviseSceneCode({
          request,
          shot,
          sceneIndex: index,
          assets: nextAssets,
          previous: shot.sceneCode,
          feedback: feedbackMessages,
          narrationSeconds: shot.audioSeconds,
          durationSeconds: shot.durationSeconds,
          captions: shot.captions,
          signal
        })
        nextShots[index] = { ...shot, sceneCode: revisedSceneCode }
        extraFiles.push({
          relativePath: generatedSceneCodePath(index),
          content: emitSandboxedSceneModule(
            index + 1,
            revisedSceneCode.code,
            JSON.stringify(revisedSceneCode.hud)
          )
        })
        revised = true
        continue
      }
      if (!shot.motion) {
        continue
      }
      revised = true
      const { jsonAssets } = splitMotionAssets(nextAssets, fallbackAssets)
      nextShots[index] = {
        ...shot,
        motion: await animateProducerShot({
          request,
          shot,
          assets: jsonAssets,
          narrationSeconds: shot.audioSeconds,
          durationSeconds: shot.durationSeconds,
          captions: shot.captions,
          priorMotion: nextShots[index - 1]?.motion,
          signal,
          previous: shot.motion,
          feedback: feedbackMessages
        })
      }
    }
    if (!revised) {
      return null
    }
    const { codeAssetIds } = splitMotionAssets(nextAssets, fallbackAssets)
    const { stageJs } = buildMotion3dComposition(
      project,
      nextShots,
      language,
      preset,
      visualDefaults,
      undefined,
      codeAssetIds
    )
    const revisedCheck = await applyGeneratedMotionRevision({
      projectId: project.id,
      projectDir,
      expectedRevision: revision,
      stageJs,
      ...(extraFiles.length ? { extraFiles } : {}),
      adapter,
      deps,
      locks,
      tx,
      signal,
      research
    })
    currentShots.splice(0, currentShots.length, ...nextShots)
    currentAssets.splice(0, currentAssets.length, ...nextAssets)
    return { ...revisedCheck, reviewScenes: motion3dReviewScenes(nextShots, project.fps) }
  }
}
