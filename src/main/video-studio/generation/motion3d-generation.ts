import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { VideoStudioProject } from '../../../shared/video-studio/video-studio-project'
import type { VideoStudioGeneration } from '../../../shared/video-studio/video-studio-generation-contract'
import type {
  VideoEngineProcessDeps,
  VideoRenderEngineAdapter
} from '../engines/video-render-engine'
import type { VideoEngineCheckResult } from '../../../shared/video-studio/video-studio-validation-contract'
import { probeRemotionSceneRuntime } from '../engines/remotion-scene-runtime'
import { scaffoldHyperFramesComposition } from '../video-studio-hyperframes-template'
import type { VideoStudioLockCoordinator } from '../video-studio-locks'
import type { VideoStudioTransactionCoordinator } from '../video-studio-transactions'
import type { VideoStudioTrustStore } from '../video-studio-trust-store'
import { writeGeneratedVideoAssets } from './write-motion3d-assets'
import { buildMotion3dComposition } from './motion3d-composition'
import { researchMotion3dIdea, writeMotion3dResearch } from './motion3d-idea-research'
import { motion3dModelFromHost } from './motion3d-plan'
import { writeMotion3dProductionComposition } from './motion3d-production-composition'
import {
  checkStagedMotion3dComposition,
  inspectEmptyMotion3dProject,
  installStagedMotion3dProject,
  stageMotion3dResearchDraft
} from './motion3d-project-staging'
import {
  generateProducerNarration,
  resolveProducerVoice,
  type GeneratedShot
} from './generate-producer-narration'
import { inspectMotion3dResearchDraft } from './motion3d-research-draft'
import { applyGeneratedMotionRevision } from './revise-generated-motion'
import { motion3dReviewScenes } from './motion3d-review-scenes'
import type { CreativeReviewResult, CreativeReviewScene } from './video-studio-creative-qa'
import {
  animateProducerShot,
  designProducerAssets,
  directProducerVideo,
  videoProducerRequest,
  type VideoProducerSession
} from './video-producer-planning'
import { analyzeVideoProducerReferences } from './video-producer-reference'

import { runtimeFiles, writeMotionRuntime } from './write-motion-runtime'

export type VerifiedProducerComposition = {
  inputFingerprint: string
  check: VideoEngineCheckResult
  reviewScenes: CreativeReviewScene[]
}

export type PreparedMotion3dProject = VerifiedProducerComposition & {
  project: VideoStudioProject
  revise: (
    revision: string,
    findings: CreativeReviewResult['findings']
  ) => Promise<VerifiedProducerComposition | null>
}

export type Motion3dGenerationStage =
  | 'generate_research'
  | 'generate_reference'
  | 'generate_idea'
  | 'generate_assets'
  | 'generate_motion'
  | 'generate_narration'
  | 'generate_composition'
  | 'generate_check'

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
}): Promise<PreparedMotion3dProject> {
  const { projectDir, adapter, deps, trustStore, locks, tx, signal, stage } = params
  const empty = await inspectEmptyMotion3dProject(projectDir)
  const research = empty
    ? null
    : await inspectMotion3dResearchDraft(projectDir, params.project, trustStore).catch(() => null)
  if (!empty && !research) {
    throw new Error('video_studio_auto_3d_existing_files')
  }
  if (!empty && params.generation?.idea) {
    throw new Error('video_studio_auto_3d_existing_files')
  }
  await deps.hydrateShellPath(false)
  const voice = await resolveProducerVoice(deps, params.generation?.narration)
  const ffmpeg = await deps.resolveCommand('ffmpeg')
  if (!ffmpeg || !(await deps.resolveCommand('ffprobe'))) {
    throw new Error('video_studio_auto_3d_media_missing')
  }
  await mkdir(dirname(projectDir), { recursive: true })
  const staged = await mkdtemp(join(dirname(projectDir), '.motion3d-'))
  try {
    const model = params.bot ? null : motion3dModelFromHost(params.generation?.modelId)
    const request = params.bot?.request ?? videoProducerRequest(model!)
    const references = params.generation?.references
    if (references) {
      stage('generate_reference')
    }
    const referenceAnalysis = references
      ? await analyzeVideoProducerReferences(references, deps, signal)
      : undefined
    stage('generate_research')
    const newResearch = research
      ? undefined
      : await researchMotion3dIdea(
          params.project.id,
          params.generation?.idea ?? {
            mode: 'manual',
            text: params.project.prompt.trim() || params.project.title
          },
          request,
          signal
        )
    const context = newResearch ?? research?.context
    if (!context?.sources.length) {
      throw new Error('video_studio_auto_3d_research_failed')
    }
    stage('generate_idea')
    const remotion = await probeRemotionSceneRuntime(deps)
    const plan = await directProducerVideo({
      request,
      project: params.project,
      research: context,
      references: referenceAnalysis,
      remotionAvailable: remotion.available,
      signal
    })
    stage('generate_assets')
    const assets = await designProducerAssets(request, plan, signal)
    stage('generate_narration')
    await mkdir(join(staged, 'assets', 'audio'), { recursive: true })
    const shots = await generateProducerNarration({
      directory: staged,
      plan,
      fps: params.project.fps,
      voice,
      ffmpeg,
      deps,
      signal
    }).catch((error: unknown) => {
      signal.throwIfAborted()
      if (error instanceof Error && error.message.startsWith('video_studio_')) {
        throw error
      }
      throw new Error('video_studio_auto_3d_voice_failed', { cause: error })
    })
    const shotTotal = shots.reduce((sum, shot) => sum + shot.durationSeconds, 0)
    const durationSeconds = Math.ceil(shotTotal - 0.00001)
    if (durationSeconds < 5 || durationSeconds > 180) {
      throw new Error('video_studio_auto_3d_plan_invalid')
    }
    const project: VideoStudioProject = {
      ...params.project,
      durationSeconds,
      workflowStage: 'production'
    }
    shots[0].durationSeconds += durationSeconds - shotTotal
    stage('generate_motion')
    const preset = research?.openMotionPreset
    let priorMotion: GeneratedShot['motion']
    for (const shot of shots) {
      signal.throwIfAborted()
      if (shot.chart) {
        shot.engine = 'remotion'
        shot.engineReason = 'Source-backed comparison uses the Remotion chart composition.'
      } else {
        shot.engineReason = remotion.available
          ? 'Scene uses procedural 3D assets and motion in Three.js.'
          : 'Remotion is unavailable on this host; scene was planned for Three.js.'
        shot.motion = await animateProducerShot({
          request,
          shot,
          assets,
          narrationSeconds: shot.audioSeconds,
          durationSeconds: shot.durationSeconds,
          captions: shot.captions,
          priorMotion,
          signal
        })
        priorMotion = shot.motion
      }
    }
    stage('generate_composition')
    await scaffoldHyperFramesComposition(staged, project)
    await (research
      ? stageMotion3dResearchDraft(staged, research)
      : writeFile(
          join(staged, 'BRIEF.md'),
          `# ${plan.title}\n\n${newResearch?.brief ?? plan.idea}\n\nProducer: ${params.generation?.botId ?? model?.id}\n`
        ))
    if (newResearch) {
      await writeMotion3dResearch(staged, newResearch)
    }
    const assetFiles = await writeGeneratedVideoAssets(staged, assets)
    await writeMotionRuntime(staged, signal).catch((error: unknown) => {
      throw new Error('video_studio_auto_3d_asset_failed', { cause: error })
    })
    const compositionFiles = await writeMotion3dProductionComposition({
      project,
      shots,
      language: plan.language,
      idea: plan.idea,
      preset,
      staged,
      deps,
      signal,
      referenceAnalysis
    })
    stage('generate_check')
    const verified = await checkStagedMotion3dComposition({
      staged,
      adapter,
      deps,
      signal,
      research
    })
    await installStagedMotion3dProject({
      staged,
      projectDir,
      project: params.project,
      research,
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
    return {
      project,
      ...verified,
      reviewScenes: motion3dReviewScenes(shots, project.fps),
      async revise(revision: string, findings: CreativeReviewResult['findings']) {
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
        const { stageJs } = buildMotion3dComposition(project, next, plan.language, preset)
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
  } finally {
    await rm(staged, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 })
  }
}
