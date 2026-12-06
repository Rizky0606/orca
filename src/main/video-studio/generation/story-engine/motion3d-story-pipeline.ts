import type {
  Motion3dGenerationStage,
  VideoStudioGeneration
} from '../../../../shared/video-studio/video-studio-generation-contract'
import type { VideoStudioProject } from '../../../../shared/video-studio/video-studio-project'
import { probeRemotionSceneRuntime } from '../../engines/remotion-scene-runtime'
import type { VideoEngineProcessDeps } from '../../engines/video-render-engine'
import { researchMotion3dIdea } from '../motion3d-idea-research'
import type { Motion3dResearchContext, Motion3dResearchDraft } from '../motion3d-research-draft'
import type { StageCheckpointStore } from '../motion3d-stage-checkpoints'
import { runCheckpointedStage, StageCheckpointSchemas } from '../motion3d-stage-runner'
import {
  directProducerVideo,
  type ProducerScript,
  type VideoProducerRequest
} from '../video-producer-planning'
import {
  analyzeVideoProducerReferences,
  type VideoProducerReferenceAnalysis
} from '../video-producer-reference'
import { designProducerAnalogy, type AnalogyDesign } from './analogy-designer'
import { writeAndCritiqueBeatScript, type BeatScriptStageOutput } from './beat-script-engine'

export type Motion3dStoryPipelineResult = {
  referenceAnalysis?: VideoProducerReferenceAnalysis[]
  newResearch?: Motion3dResearchContext
  context: Motion3dResearchContext
  analogy: AnalogyDesign
  scriptStage: BeatScriptStageOutput
  remotionAvailable: boolean
  plan: ProducerScript
}

export async function runMotion3dStoryPipeline(params: {
  project: VideoStudioProject
  projectDir: string
  generation?: VideoStudioGeneration
  research: Motion3dResearchDraft | null
  request: VideoProducerRequest
  deps: VideoEngineProcessDeps
  checkpoints: StageCheckpointStore
  stage: (step: Motion3dGenerationStage) => void
  onLog?: (line: string) => void
  signal: AbortSignal
}): Promise<Motion3dStoryPipelineResult> {
  const {
    project,
    projectDir,
    generation,
    research,
    request,
    deps,
    checkpoints,
    stage,
    onLog,
    signal
  } = params

  const references = generation?.references
  const referenceAnalysis = references
    ? await runCheckpointedStage({
        checkpoints,
        stage: 'generate_reference',
        input: { references },
        schema: StageCheckpointSchemas.references,
        onStage: stage,
        onLog,
        execute: () => analyzeVideoProducerReferences(references, deps, signal)
      })
    : undefined

  const manualBrief = project.prompt.trim()
  const ideaInput =
    generation?.idea ??
    (manualBrief ? { mode: 'manual' as const, text: manualBrief } : { mode: 'auto' as const })
  const newResearch = research
    ? undefined
    : await runCheckpointedStage({
        checkpoints,
        stage: 'generate_research',
        input: { projectId: project.id, idea: ideaInput },
        schema: StageCheckpointSchemas.research,
        onStage: stage,
        onLog,
        execute: () =>
          researchMotion3dIdea(project.id, ideaInput, request, signal, { projectDir, onLog })
      })
  const context = newResearch ?? research?.context
  if (!context?.sources.length) {
    throw new Error('video_studio_auto_3d_research_failed')
  }

  const analogy = await runCheckpointedStage({
    checkpoints,
    stage: 'generate_analogy',
    input: { title: project.title, context },
    schema: StageCheckpointSchemas.analogy,
    onStage: stage,
    onLog,
    execute: async () => {
      onLog?.('[analogy] Designing everyday physical analogy & break-point…')
      const built = await designProducerAnalogy({
        request,
        title: project.title,
        research: context,
        signal
      })
      onLog?.(`[analogy] Selected "${built.analogy.object}" (${built.mapping.length} mappings)`)
      return built
    }
  })

  const scriptStage = await runCheckpointedStage({
    checkpoints,
    stage: 'generate_script',
    input: {
      title: project.title,
      durationSeconds: project.durationSeconds,
      analogy,
      context
    },
    schema: StageCheckpointSchemas.script,
    onStage: stage,
    onLog,
    execute: async () => {
      onLog?.(`[script] Writing & reviewing beat script (~${project.durationSeconds}s)…`)
      const result = await writeAndCritiqueBeatScript({
        request,
        title: project.title,
        targetSeconds: project.durationSeconds,
        analogy,
        research: context,
        onLog,
        signal
      })
      onLog?.(
        `[script-critic] avg=${result.review.average} min=${result.review.minScore} style=${result.script.style} rounds=${result.rounds}`
      )
      return result
    }
  })

  const remotion = await probeRemotionSceneRuntime(deps)
  const plan = await runCheckpointedStage({
    checkpoints,
    stage: 'generate_idea',
    input: {
      title: project.title,
      durationSeconds: project.durationSeconds,
      context,
      analogy,
      beatScript: scriptStage.script,
      referenceAnalysis,
      remotionAvailable: remotion.available
    },
    schema: StageCheckpointSchemas.idea,
    onStage: stage,
    onLog,
    execute: async () => {
      onLog?.('[director] Directing scenes & running fact-check…')
      const directed = await directProducerVideo({
        request,
        project,
        research: context,
        analogy,
        beatScript: scriptStage.script,
        references: referenceAnalysis,
        remotionAvailable: remotion.available,
        signal
      })
      onLog?.(`[director] Planned "${directed.title}" (${directed.shots.length} scenes)`)
      return directed
    }
  })

  return {
    referenceAnalysis,
    newResearch,
    context,
    analogy,
    scriptStage,
    remotionAvailable: remotion.available,
    plan
  }
}
