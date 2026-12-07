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
import type { GeneratedShot } from './generate-producer-narration'
import type { GeneratedMotionAsset } from './motion3d-asset-coder'
import type { GeneratedVideoAsset } from './motion3d-assets'
import { writeMotion3dResearch } from './motion3d-idea-research'
import type { Motion3dOpenMotionPreset } from './motion3d-openmotion-preset'
import { runCheckWithTargetedRepair } from './motion3d-post-check-repair'
import { writeMotion3dProductionComposition } from './motion3d-production-composition'
import {
  type checkStagedMotion3dComposition,
  stageMotion3dResearchDraft
} from './motion3d-project-staging'
import type { Motion3dResearchContext, Motion3dResearchDraft } from './motion3d-research-draft'
import { computeStageInputHash, type StageCheckpointStore } from './motion3d-stage-checkpoints'
import { splitMotionAssets, writeAllStagedAssets } from './motion3d-staged-assets'
import type { Motion3dVisualDefaults } from './motion3d-visual-style'
import { writeAnalogyDesignArtifact, type AnalogyDesign } from './story-engine/analogy-designer'
import {
  writeBeatScriptArtifact,
  type BeatScriptStageOutput
} from './story-engine/beat-script-engine'
import type { ProducerScript, VideoProducerRequest } from './video-producer-planning'
import type { VideoProducerReferenceAnalysis } from './video-producer-reference'
import type { CreativeReviewScene } from './video-studio-creative-qa'
import { writeMotionRuntime } from './write-motion-runtime'

export { createMotion3dRevisionHandler } from './motion3d-qa-revision'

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
  assets: readonly GeneratedMotionAsset[]
  fallbackAssets?: readonly GeneratedVideoAsset[]
  request?: VideoProducerRequest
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
  assets: GeneratedMotionAsset[]
  fallbackAssets: GeneratedVideoAsset[]
}> {
  const {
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
  const compHash = computeStageInputHash({ project, shots, assets, fallbackAssets, preset })
  const workingAssets: GeneratedMotionAsset[] = [...assets]
  const workingFallbackAssets: GeneratedVideoAsset[] = [...(fallbackAssets ?? [])]
  const { codeAssets, jsonAssets, codeAssetIds } = splitMotionAssets(
    workingAssets,
    workingFallbackAssets
  )
  let initialAssetFiles: string[]
  let initialCompositionFiles: string[]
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
    initialAssetFiles = await writeAllStagedAssets(staged, codeAssets, jsonAssets)
    await writeMotionRuntime(staged, signal).catch((error: unknown) => {
      throw new Error('video_studio_auto_3d_asset_failed', { cause: error })
    })
    initialCompositionFiles = await writeMotion3dProductionComposition({
      project,
      projectDir,
      shots,
      codeAssetIds,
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
      { files: [...initialAssetFiles, ...initialCompositionFiles] },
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
    const { verified, assetFiles, compositionFiles } = await runCheckWithTargetedRepair({
      staged,
      projectDir,
      project,
      plan,
      shots,
      workingAssets,
      workingFallbackAssets,
      initialAssetFiles,
      initialCompositionFiles,
      request,
      preset,
      visualDefaults,
      research,
      referenceAnalysis,
      adapter,
      deps,
      onLog,
      signal
    })
    await checkpoints.saveSuccess(
      'generate_check',
      checkHash,
      {
        inputFingerprint: verified.inputFingerprint,
        passed: verified.check.productionGate.allowed
      },
      Date.now() - checkStart
    )
    return {
      verified,
      assetFiles,
      compositionFiles,
      assets: workingAssets,
      fallbackAssets: workingFallbackAssets
    }
  } catch (error) {
    await checkpoints.saveFailure('generate_check', checkHash, error, Date.now() - checkStart)
    throw error
  }
}
