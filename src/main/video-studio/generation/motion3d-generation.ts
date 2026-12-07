import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type {
  Motion3dGenerationStage,
  VideoStudioGeneration
} from '../../../shared/video-studio/video-studio-generation-contract'
import type { VideoStudioProject } from '../../../shared/video-studio/video-studio-project'
import type {
  VideoEngineProcessDeps,
  VideoRenderEngineAdapter
} from '../engines/video-render-engine'
import type { VideoStudioLockCoordinator } from '../video-studio-locks'
import type { VideoStudioTransactionCoordinator } from '../video-studio-transactions'
import type { VideoStudioTrustStore } from '../video-studio-trust-store'
import { summarizeRecurringQaRules } from './creative-qa-findings-log'
import {
  generateProducerNarration,
  resolveProducerVoice,
  type GeneratedShot
} from './generate-producer-narration'
import {
  createMotion3dRevisionHandler,
  runStagedCompositionAndCheck,
  type VerifiedProducerComposition
} from './motion3d-composition-stage'
import { writeVideoProjectMetricsSummary } from './motion3d-metrics-summary'
import { loadProjectStyleProfile, resolveMotion3dVisualDefaults } from './motion3d-visual-style'
import {
  createMotion3dModelRequest,
  loadMotion3dModelsConfig,
  resolveAnimatorConcurrency
} from './motion3d-model-client'
import { motion3dFallbackModelsFromHost, motion3dModelFromHost } from './motion3d-plan'
import {
  inspectEmptyMotion3dProject,
  installStagedMotion3dProject,
  isRuntimeOnlyMotion3dDir
} from './motion3d-project-staging'
import { inspectMotion3dResearchDraft } from './motion3d-research-draft'
import { motion3dReviewScenes } from './motion3d-review-scenes'
import {
  createStageCheckpointStore,
  hasMotion3dStageCheckpoints
} from './motion3d-stage-checkpoints'
import {
  animateShotsWithContinuity,
  applyMotionResultsToShots,
  restoreCheckpointNarrationAudio,
  runCheckpointedStage,
  StageCheckpointSchemas
} from './motion3d-stage-runner'
import { designCodeAssetsWithFallback, type GeneratedMotionAsset } from './motion3d-asset-coder'
import { runMotion3dStoryPipeline } from './story-engine/motion3d-story-pipeline'
import type { VideoProducerSession } from './video-producer-planning'
import type { CreativeReviewResult } from './video-studio-creative-qa'
import { runtimeFiles } from './write-motion-runtime'

export type { Motion3dGenerationStage, VerifiedProducerComposition }

export type PreparedMotion3dProject = VerifiedProducerComposition & {
  project: VideoStudioProject
  revise: (
    revision: string,
    findings: CreativeReviewResult['findings']
  ) => Promise<VerifiedProducerComposition | null>
}

export async function prepareMotion3dProject(params: {
  project: VideoStudioProject
  projectDir: string
  adapter: VideoRenderEngineAdapter
  deps: VideoEngineProcessDeps
  trustStore: VideoStudioTrustStore
  locks: VideoStudioLockCoordinator
  tx: VideoStudioTransactionCoordinator
  signal: AbortSignal
  generation?: VideoStudioGeneration
  bot?: VideoProducerSession
  stage: (step: Motion3dGenerationStage) => void
  onLog?: (line: string) => void
}): Promise<PreparedMotion3dProject> {
  const { projectDir, adapter, deps, trustStore, locks, tx, signal, stage, onLog } = params
  const empty = await inspectEmptyMotion3dProject(projectDir)
  const hasCheckpoints = !empty && (await hasMotion3dStageCheckpoints(projectDir))
  const runtimeOnly = !empty && !hasCheckpoints && (await isRuntimeOnlyMotion3dDir(projectDir))
  const research =
    empty || hasCheckpoints || runtimeOnly
      ? null
      : await inspectMotion3dResearchDraft(projectDir, params.project, trustStore).catch(() => null)
  if (
    (!empty && !research && !hasCheckpoints && !runtimeOnly) ||
    (!empty && !hasCheckpoints && !runtimeOnly && params.generation?.idea)
  ) {
    throw new Error('video_studio_auto_3d_existing_files')
  }
  await deps.hydrateShellPath(false)
  const voice = await resolveProducerVoice(deps, params.generation?.narration, { projectDir })
  const ffmpeg = await deps.resolveCommand('ffmpeg')
  if (!ffmpeg || !(await deps.resolveCommand('ffprobe'))) {
    throw new Error('video_studio_auto_3d_media_missing')
  }
  await mkdir(dirname(projectDir), { recursive: true })
  const checkpoints = await createStageCheckpointStore(
    projectDir,
    params.generation?.resumeFromStage
  )
  const staged = await mkdtemp(join(dirname(projectDir), '.motion3d-'))
  try {
    const modelsConfig = params.bot ? undefined : await loadMotion3dModelsConfig(projectDir)
    const model = params.bot ? null : motion3dModelFromHost(params.generation?.modelId)
    const request =
      params.bot?.request ??
      createMotion3dModelRequest({
        defaultModel: model!,
        fallbackModels: model ? motion3dFallbackModelsFromHost(model) : undefined,
        modelsConfig,
        metricsPath: join(projectDir, 'metrics', 'llm-calls.jsonl'),
        onLog
      })

    const { referenceAnalysis, newResearch, analogy, scriptStage, remotionAvailable, plan } =
      await runMotion3dStoryPipeline({
        project: params.project,
        projectDir,
        generation: params.generation,
        research,
        request,
        deps,
        checkpoints,
        stage,
        onLog,
        signal
      })

    const assets: GeneratedMotionAsset[] = await runCheckpointedStage({
      checkpoints,
      stage: 'generate_assets',
      input: { shots: plan.shots },
      schema: StageCheckpointSchemas.assets,
      onStage: stage,
      onLog,
      execute: async () => {
        onLog?.(`[assets] Designing 3D procedural assets for ${plan.shots.length} scenes…`)
        const built = await designCodeAssetsWithFallback({
          request,
          plan,
          signal,
          projectDir,
          onLog
        })
        onLog?.(`[assets] Ready: ${built.length} 3D assets`)
        return built
      }
    })

    await mkdir(join(staged, 'assets', 'audio'), { recursive: true })
    const shots: GeneratedShot[] = await runCheckpointedStage({
      checkpoints,
      stage: 'generate_narration',
      input: {
        language: plan.language,
        fps: params.project.fps,
        narrationConfig: params.generation?.narration ?? { provider: voice.provider },
        narrations: plan.shots.map((shot) => shot.narration)
      },
      schema: StageCheckpointSchemas.narration,
      onStage: stage,
      onLog,
      verifyReusable: (cached) => restoreCheckpointNarrationAudio(projectDir, staged, cached),
      execute: () =>
        generateProducerNarration({
          directory: staged,
          plan,
          fps: params.project.fps,
          voice,
          ffmpeg,
          deps,
          signal,
          onLog
        }).catch((error: unknown) => {
          signal.throwIfAborted()
          if (error instanceof Error && error.message.startsWith('video_studio_')) {
            throw error
          }
          throw new Error('video_studio_auto_3d_voice_failed', { cause: error })
        })
    })

    const shotTotal = shots.reduce((sum, shot) => sum + shot.durationSeconds, 0)
    const durationSeconds = Math.ceil(shotTotal - 0.00001)
    if (durationSeconds < 5 || durationSeconds > 180) {
      throw new Error('video_studio_auto_3d_plan_invalid')
    }
    const project: VideoStudioProject = {
      ...params.project,
      title: plan.title || params.project.title,
      durationSeconds,
      workflowStage: 'production'
    }
    shots[0]!.durationSeconds += durationSeconds - shotTotal

    const preset = research?.openMotionPreset
    const styleProfile = await loadProjectStyleProfile(projectDir, project.styleProfileId)
    const visualDefaults = resolveMotion3dVisualDefaults({ styleProfile, quality: 'delivery' })
    const recurringQaRules = await summarizeRecurringQaRules(projectDir)
    const motionResults = await runCheckpointedStage({
      checkpoints,
      stage: 'generate_motion',
      input: { shots, assets, remotionAvailable },
      schema: StageCheckpointSchemas.motion,
      onStage: stage,
      onLog,
      execute: () =>
        animateShotsWithContinuity({
          shots,
          assets,
          request,
          remotionAvailable,
          concurrency: resolveAnimatorConcurrency(modelsConfig),
          recurringQaRules,
          projectDir,
          onLog,
          signal
        })
    })
    applyMotionResultsToShots(shots, motionResults)
    const fallbackAssets = motionResults.flatMap((entry) => entry.fallbackAssets ?? [])

    const {
      verified,
      assetFiles,
      compositionFiles,
      assets: checkedAssets,
      fallbackAssets: checkedFallbackAssets
    } = await runStagedCompositionAndCheck({
      staged,
      projectDir,
      project,
      plan,
      shots,
      assets,
      fallbackAssets,
      request,
      preset,
      visualDefaults,
      research,
      newResearch,
      analogy,
      scriptStage,
      producerLabel: params.generation?.botId ?? model?.id,
      referenceAnalysis,
      adapter,
      deps,
      checkpoints,
      stage,
      onLog,
      signal
    })

    await checkpoints.copyCheckpointsTo(staged)
    await installStagedMotion3dProject({
      staged,
      projectDir,
      project: params.project,
      research,
      resumed: hasCheckpoints,
      trustStore,
      locks,
      tx,
      signal,
      generatedFiles: [
        'project.json',
        ...runtimeFiles.map(([name]) => `assets/vendor/${name}`),
        ...assetFiles,
        ...compositionFiles
      ]
    })
    await writeVideoProjectMetricsSummary(projectDir).catch(() => {})

    return {
      project,
      ...verified,
      reviewScenes: motion3dReviewScenes(shots, project.fps),
      revise: createMotion3dRevisionHandler({
        project,
        projectDir,
        shots,
        assets: checkedAssets,
        fallbackAssets: checkedFallbackAssets,
        plan,
        language: plan.language,
        preset,
        visualDefaults,
        request,
        adapter,
        deps,
        locks,
        tx,
        research,
        signal
      })
    }
  } finally {
    await rm(staged, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 })
  }
}
