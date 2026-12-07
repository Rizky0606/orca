import { copyFile, mkdir, stat } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import * as z from 'zod'
import {
  StoryBeatTypeSchema,
  type Motion3dGenerationStage
} from '../../../shared/video-studio/video-studio-generation-contract'
import { VideoStudioResearchSourceSchema } from '../../../shared/video-studio/video-studio-storyboard-contract'
import type { GeneratedShot } from './generate-producer-narration'
import { GeneratedMotionAssetSchema, type GeneratedMotionAsset } from './motion3d-asset-coder'
import {
  GeneratedSceneMotionSchema,
  GeneratedVideoAssetSchema,
  type GeneratedVideoAsset
} from './motion3d-assets'
import { SHOT_TRANSITIONS } from './motion3d-stage-spec'
import { ClaimLedgerEntrySchema } from './motion3d-claim-ledger'
import { runWithConcurrencyLimit } from './motion3d-model-client'
import type { Motion3dResearchContext } from './motion3d-research-draft'
import {
  animateSceneCodeWithFallback,
  GeneratedSceneCodeSchema,
  type GeneratedSceneCode
} from './motion3d-scene-coder'
import { computeStageInputHash, type StageCheckpointStore } from './motion3d-stage-checkpoints'
import { AnalogyDesignSchema } from './story-engine/analogy-designer'
import { BeatScriptStageOutputSchema } from './story-engine/beat-script-engine'
import { TopicSelectionArtifactSchema } from './story-engine/topic-discovery'
import type { ProducerScript, VideoProducerRequest } from './video-producer-planning'

import type { VideoProducerReferenceAnalysis } from './video-producer-reference'

const ProducerScriptCheckpointSchema: z.ZodType<ProducerScript> = z.custom<ProducerScript>(
  (value) =>
    typeof value === 'object' &&
    value !== null &&
    typeof (value as ProducerScript).title === 'string' &&
    Array.isArray((value as ProducerScript).shots) &&
    (value as ProducerScript).shots.length >= 2
)

const ReferenceAnalysisCheckpointSchema: z.ZodType<VideoProducerReferenceAnalysis[]> = z.custom<
  VideoProducerReferenceAnalysis[]
>((value) => Array.isArray(value))

const ResearchContextCheckpointSchema: z.ZodType<Motion3dResearchContext> = z.object({
  brief: z.string(),
  report: z.string(),
  sources: z.array(VideoStudioResearchSourceSchema),
  outline: z.array(z.object({ title: z.string(), notes: z.string().optional() })),
  claims: z.array(ClaimLedgerEntrySchema).optional(),
  topicSelection: TopicSelectionArtifactSchema.optional(),
  failedTopics: z
    .array(z.object({ title: z.string(), query: z.string(), status: z.literal('riset_gagal') }))
    .optional()
})

const NarrationShotCheckpointSchema = z.object({
  heading: z.string(),
  narration: z.string(),
  action: z.string(),
  assetIds: z.array(z.string()),
  evidence: z.array(z.number().int().min(1)),
  transitionIn: z.enum(SHOT_TRANSITIONS),
  beat: StoryBeatTypeSchema.optional(),
  mappingRef: z.number().int().nonnegative().nullable().optional(),
  audioSeconds: z.number().positive(),
  durationSeconds: z.number().positive(),
  audioExtension: z.enum(['wav', 'mp3']).optional(),
  captions: z.array(z.object({ start: z.number(), end: z.number(), text: z.string() })).optional(),
  narrationProvider: z.enum(['gemini', 'edge', 'kokoro']).optional(),
  narrationCached: z.boolean().optional(),
  chart: z
    .object({
      unit: z.string(),
      values: z.array(z.object({ label: z.string(), value: z.number() })),
      source: z.number().int().min(1)
    })
    .optional()
})

const CheckpointAssetEntrySchema = z.preprocess((raw) => {
  if (raw && typeof raw === 'object' && !Array.isArray(raw) && !('mode' in raw)) {
    return { mode: 'json-fallback', asset: raw }
  }
  return raw
}, GeneratedMotionAssetSchema)

export const StageCheckpointSchemas = {
  references: ReferenceAnalysisCheckpointSchema,
  research: ResearchContextCheckpointSchema,
  analogy: AnalogyDesignSchema,
  script: BeatScriptStageOutputSchema,
  idea: ProducerScriptCheckpointSchema,
  assets: z.array(CheckpointAssetEntrySchema),
  narration: z.array(NarrationShotCheckpointSchema) as z.ZodType<GeneratedShot[]>,
  motion: z.array(
    z.object({
      sceneIndex: z.number().int().nonnegative(),
      engine: z.enum(['hyperframes', 'remotion']).optional(),
      engineReason: z.string().optional(),
      visualMode: z.enum(['code', 'json-fallback']).optional(),
      sceneCode: GeneratedSceneCodeSchema.optional(),
      motion: GeneratedSceneMotionSchema.optional(),
      fallbackAssets: z.array(GeneratedVideoAssetSchema).optional()
    })
  )
}

export async function runCheckpointedStage<T>(params: {
  checkpoints: StageCheckpointStore
  stage: Motion3dGenerationStage
  input: unknown
  schema: z.ZodType<T>
  onStage: (step: Motion3dGenerationStage) => void
  onLog?: (line: string) => void
  verifyReusable?: (value: T) => Promise<boolean>
  execute: () => Promise<T>
}): Promise<T> {
  const { checkpoints, stage, input, schema, onStage, onLog, verifyReusable, execute } = params
  onStage(stage)
  const inputHash = computeStageInputHash(input)
  const reusable = await checkpoints.readReusable(stage, inputHash, schema)
  if (reusable !== null && (!verifyReusable || (await verifyReusable(reusable)))) {
    onLog?.(`[checkpoint] ${stage}: reused (${inputHash.slice(0, 8)})`)
    return reusable
  }
  const startedAt = Date.now()
  try {
    const result = await execute()
    await checkpoints.saveSuccess(stage, inputHash, result, Date.now() - startedAt)
    return result
  } catch (error) {
    await checkpoints.saveFailure(stage, inputHash, error, Date.now() - startedAt)
    throw error
  }
}

export async function restoreCheckpointNarrationAudio(
  projectDir: string,
  stagedDir: string,
  shots: readonly GeneratedShot[]
): Promise<boolean> {
  for (const [index, shot] of shots.entries()) {
    const ext = shot.audioExtension ?? 'mp3'
    const rel = `assets/audio/scene-${index + 1}.${ext}`
    const source = join(projectDir, rel)
    if (!(await stat(source).catch(() => null))?.isFile()) {
      return false
    }
    const target = join(stagedDir, rel)
    await mkdir(dirname(target), { recursive: true })
    await copyFile(source, target)
  }
  return true
}

/**
 * Groups consecutive 3D shots that share at least one asset ID into sequential chains
 * so `priorMotion` preserves world continuity, while independent world chains run in parallel.
 */
export function groupShotIndicesByWorldContinuity(shots: readonly GeneratedShot[]): number[][] {
  const chains: number[][] = []
  let current: number[] = []
  let currentAssets = new Set<string>()

  for (const [index, shot] of shots.entries()) {
    if (shot.chart) {
      if (current.length) {
        chains.push(current)
        current = []
        currentAssets = new Set()
      }
      chains.push([index])
      continue
    }
    const sharesAsset = shot.assetIds.some((id) => currentAssets.has(id))
    if (current.length > 0 && !sharesAsset) {
      chains.push(current)
      current = [index]
      currentAssets = new Set(shot.assetIds)
    } else {
      current.push(index)
      for (const id of shot.assetIds) {
        currentAssets.add(id)
      }
    }
  }
  if (current.length) {
    chains.push(current)
  }
  return chains
}

export type MotionStageShotResult = {
  sceneIndex: number
  engine?: 'hyperframes' | 'remotion'
  engineReason?: string
  visualMode?: 'code' | 'json-fallback'
  sceneCode?: GeneratedSceneCode
  motion?: GeneratedShot['motion']
  fallbackAssets?: GeneratedVideoAsset[]
}

export async function animateShotsWithContinuity(params: {
  shots: GeneratedShot[]
  assets: readonly GeneratedMotionAsset[]
  request: VideoProducerRequest
  remotionAvailable: boolean
  concurrency: number
  recurringQaRules?: readonly string[]
  projectDir?: string
  onLog?: (line: string) => void
  signal: AbortSignal
}): Promise<MotionStageShotResult[]> {
  const {
    shots,
    assets,
    request,
    remotionAvailable,
    concurrency,
    recurringQaRules,
    projectDir,
    onLog,
    signal
  } = params
  const chains = groupShotIndicesByWorldContinuity(shots)
  const fallbackAssetsByIndex = new Map<number, GeneratedVideoAsset[]>()
  await runWithConcurrencyLimit(
    chains,
    concurrency,
    async (chain) => {
      let priorMotion: GeneratedShot['motion']
      let priorContinuity: string | undefined
      for (const index of chain) {
        signal.throwIfAborted()
        const shot = shots[index]!
        onLog?.(`[motion] Scene ${index + 1}/${shots.length}: ${shot.heading}…`)
        if (shot.chart) {
          shot.engine = 'remotion'
          shot.engineReason = 'Source-backed comparison uses the Remotion chart composition.'
          priorMotion = undefined
          priorContinuity = undefined
        } else {
          const result = await animateSceneCodeWithFallback({
            request,
            shot,
            sceneIndex: index,
            assets,
            narrationSeconds: shot.audioSeconds,
            durationSeconds: shot.durationSeconds,
            captions: shot.captions,
            priorContinuity,
            priorMotion,
            recurringQaRules,
            projectDir,
            onLog,
            signal
          })
          if (result.visualMode === 'code') {
            shot.visualMode = 'code'
            shot.sceneCode = result.sceneCode
            shot.motion = undefined
            shot.engineReason = remotionAvailable
              ? 'Scene uses modular Three.js code assets and scene module.'
              : 'Remotion is unavailable on this host; scene uses modular Three.js code.'
            priorContinuity = result.sceneCode.continuityNote ?? shot.action
            priorMotion = undefined
          } else {
            shot.visualMode = 'json-fallback'
            shot.motion = result.motion
            shot.sceneCode = undefined
            shot.engineReason = remotionAvailable
              ? 'Scene uses procedural 3D assets and motion in Three.js.'
              : 'Remotion is unavailable on this host; scene was planned for Three.js.'
            priorMotion = result.motion
            priorContinuity = undefined
            if (result.fallbackAssets?.length) {
              fallbackAssetsByIndex.set(index, result.fallbackAssets)
            }
          }
        }
      }
    },
    signal
  )
  return shots.map((shot, sceneIndex) => {
    const fallbackAssets = fallbackAssetsByIndex.get(sceneIndex)
    return {
      sceneIndex,
      ...(shot.engine ? { engine: shot.engine } : {}),
      ...(shot.engineReason ? { engineReason: shot.engineReason } : {}),
      ...(shot.visualMode ? { visualMode: shot.visualMode } : {}),
      ...(shot.sceneCode ? { sceneCode: shot.sceneCode } : {}),
      ...(shot.motion ? { motion: shot.motion } : {}),
      ...(fallbackAssets?.length ? { fallbackAssets } : {})
    }
  })
}

export function applyMotionResultsToShots(
  shots: GeneratedShot[],
  motionResults: readonly MotionStageShotResult[]
): void {
  for (const entry of motionResults) {
    const target = shots[entry.sceneIndex]
    if (target) {
      target.engine = entry.engine
      target.engineReason = entry.engineReason
      target.visualMode = entry.visualMode
      target.sceneCode = entry.sceneCode
      target.motion = entry.motion
    }
  }
}
