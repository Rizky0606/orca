import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Motion3dGenerationStage } from '../../../shared/video-studio/video-studio-generation-contract'
import type { VideoStudioProject } from '../../../shared/video-studio/video-studio-project'
import type { VideoEngineCheckResult } from '../../../shared/video-studio/video-studio-validation-contract'
import type {
  VideoEngineProcessDeps,
  VideoRenderEngineAdapter
} from '../engines/video-render-engine'
import { scaffoldHyperFramesComposition } from '../video-studio-hyperframes-template'
import type { VideoStudioLockCoordinator } from '../video-studio-locks'
import type { VideoStudioTransactionCoordinator } from '../video-studio-transactions'
import type { GeneratedShot } from './generate-producer-narration'
import type { GeneratedVideoAsset } from './motion3d-assets'
import { buildMotion3dComposition } from './motion3d-composition'
import { writeMotion3dResearch } from './motion3d-idea-research'
import type { Motion3dOpenMotionPreset } from './motion3d-openmotion-preset'
import { writeMotion3dProductionComposition } from './motion3d-production-composition'
import type { Motion3dVisualDefaults } from './motion3d-visual-style'
import {
  checkStagedMotion3dComposition,
  stageMotion3dResearchDraft
} from './motion3d-project-staging'
import type { Motion3dResearchContext, Motion3dResearchDraft } from './motion3d-research-draft'
import { motion3dReviewScenes } from './motion3d-review-scenes'
import { computeStageInputHash, type StageCheckpointStore } from './motion3d-stage-checkpoints'
import { applyGeneratedMotionRevision } from './revise-generated-motion'
import { writeAnalogyDesignArtifact, type AnalogyDesign } from './story-engine/analogy-designer'
import {
  writeBeatScriptArtifact,
  type BeatScriptStageOutput
} from './story-engine/beat-script-engine'
import {
  animateProducerShot,
  type ProducerScript,
  type VideoProducerRequest
} from './video-producer-planning'
import type { VideoProducerReferenceAnalysis } from './video-producer-reference'
import type { CreativeReviewResult, CreativeReviewScene } from './video-studio-creative-qa'
import { writeMotionRuntime } from './write-motion-runtime'
import { writeGeneratedVideoAssets } from './write-motion3d-assets'

export type VerifiedProducerComposition = {
  inputFingerprint: string
  check: VideoEngineCheckResult
  reviewScenes: CreativeReviewScene[]
}

export async function runStagedCompositionAndCheck(params: {
  staged: string
  projectDir?: string
  project: VideoStudioProject
  plan: ProducerScript
  shots: GeneratedShot[]
  assets: readonly GeneratedVideoAsset[]
  preset?: Motion3dOpenMotionPreset
  visualDefaults?: Motion3dVisualDefaults
  research: Motion3dResearchDraft | null
  newResearch?: Motion3dResearchContext
  analogy?: AnalogyDesign
  scriptStage?: BeatScriptStageOutput
  producerLabel: string | undefined
  referenceAnalysis?: readonly VideoProducerReferenceAnalysis[]
  adapter: VideoRenderEngineAdapter
  deps: VideoEngineProcessDeps
  checkpoints: StageCheckpointStore
  stage: (step: Motion3dGenerationStage) => void
  onLog?: (line: string) => void
  signal: AbortSignal
}): Promise<{
  verified: Awaited<ReturnType<typeof checkStagedMotion3dComposition>>
  assetFiles: string[]
  compositionFiles: string[]
}> {
  const {
    staged,
    projectDir,
    project,
    plan,
    shots,
    assets,
    preset,
    visualDefaults,
    research,
    newResearch,
    analogy,
    scriptStage,
    producerLabel,
    referenceAnalysis,
    adapter,
    deps,
    checkpoints,
    stage,
    onLog,
    signal
  } = params
  stage('generate_composition')
  onLog?.('[composition] Building 3D Midnight Lab HUD scenes & mastering audio (-14 LUFS)…')
  const compStart = Date.now()
  const compHash = computeStageInputHash({ project, shots, assets, preset })
  let assetFiles: string[]
  let compositionFiles: string[]
  try {
    await scaffoldHyperFramesComposition(staged, project)
    await (research
      ? stageMotion3dResearchDraft(staged, research)
      : writeFile(
          join(staged, 'BRIEF.md'),
          `# ${plan.title}\n\n${newResearch?.brief ?? plan.idea}\n\nProducer: ${producerLabel}\n`
        ))
    if (newResearch) {
      await writeMotion3dResearch(staged, newResearch)
    }
    if (analogy) {
      await writeAnalogyDesignArtifact(staged, analogy)
    }
    if (scriptStage) {
      await writeBeatScriptArtifact(staged, scriptStage)
    }
    assetFiles = await writeGeneratedVideoAssets(staged, assets)
    await writeMotionRuntime(staged, signal).catch((error: unknown) => {
      throw new Error('video_studio_auto_3d_asset_failed', { cause: error })
    })
    compositionFiles = await writeMotion3dProductionComposition({
      project,
      projectDir,
      shots,
      language: plan.language,
      idea: plan.idea,
      preset,
      visualDefaults,
      staged,
      deps,
      signal,
      referenceAnalysis
    })
    await checkpoints.saveSuccess(
      'generate_composition',
      compHash,
      { files: [...assetFiles, ...compositionFiles] },
      Date.now() - compStart
    )
  } catch (error) {
    await checkpoints.saveFailure('generate_composition', compHash, error, Date.now() - compStart)
    throw error
  }

  stage('generate_check')
  onLog?.('[check] Running HyperFrames Chromium visual & layout verification…')
  const checkStart = Date.now()
  const checkHash = computeStageInputHash({ compHash })
  try {
    let verified: Awaited<ReturnType<typeof checkStagedMotion3dComposition>>
    try {
      verified = await checkStagedMotion3dComposition({
        staged,
        adapter,
        deps,
        signal,
        research,
        onLog
      })
    } catch (firstError) {
      signal.throwIfAborted()
      const detail =
        firstError instanceof Error && firstError.cause instanceof Error
          ? firstError.cause.message
          : ''
      if (!/overlap|clip|overflow|bounds|contrast/i.test(detail)) {
        throw firstError
      }
      onLog?.('[check] Applying automatic layout clamp repair (headings, dataCards, callouts)…')
      const repairedShots = shots.map((shot) => ({
        ...shot,
        heading: shot.heading.length > 44 ? `${shot.heading.slice(0, 41).trim()}…` : shot.heading,
        ...(shot.motion
          ? {
              motion: {
                ...shot.motion,
                callouts: shot.motion.callouts?.slice(0, 2),
                dataCards: shot.motion.dataCards?.slice(0, 1)
              }
            }
          : {})
      }))
      compositionFiles = await writeMotion3dProductionComposition({
        project,
        projectDir,
        shots: repairedShots,
        language: plan.language,
        idea: plan.idea,
        preset,
        visualDefaults,
        staged,
        deps,
        signal,
        referenceAnalysis
      })
      verified = await checkStagedMotion3dComposition({
        staged,
        adapter,
        deps,
        signal,
        research,
        onLog
      })
    }
    await checkpoints.saveSuccess(
      'generate_check',
      checkHash,
      {
        inputFingerprint: verified.inputFingerprint,
        passed: verified.check.productionGate.allowed
      },
      Date.now() - checkStart
    )
    return { verified, assetFiles, compositionFiles }
  } catch (error) {
    await checkpoints.saveFailure('generate_check', checkHash, error, Date.now() - checkStart)
    throw error
  }
}

export function createMotion3dRevisionHandler(params: {
  project: VideoStudioProject
  projectDir: string
  shots: GeneratedShot[]
  assets: readonly GeneratedVideoAsset[]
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
  return async (
    revision: string,
    findings: CreativeReviewResult['findings']
  ): Promise<VerifiedProducerComposition | null> => {
    let revised = false
    const next = [...shots]
    for (const [index, shot] of shots.entries()) {
      const feedback = findings.filter(({ sceneId }) => sceneId === `scene-${index + 1}`)
      if (!feedback.length || !shot.motion) {
        continue
      }
      revised = true
      next[index] = {
        ...shot,
        motion: await animateProducerShot({
          request,
          shot,
          assets,
          narrationSeconds: shot.audioSeconds,
          durationSeconds: shot.durationSeconds,
          captions: shot.captions,
          priorMotion: next[index - 1]?.motion,
          signal,
          previous: shot.motion,
          feedback: feedback.map(({ atSeconds, message }) => `${atSeconds}s: ${message}`)
        })
      }
    }
    if (!revised) {
      return null
    }
    const { stageJs } = buildMotion3dComposition(project, next, language, preset, visualDefaults)
    const revisedCheck = await applyGeneratedMotionRevision({
      projectId: project.id,
      projectDir,
      expectedRevision: revision,
      stageJs,
      adapter,
      deps,
      locks,
      tx,
      signal,
      research
    })
    return { ...revisedCheck, reviewScenes: motion3dReviewScenes(next, project.fps) }
  }
}
