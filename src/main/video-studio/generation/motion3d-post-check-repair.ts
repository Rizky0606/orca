import type { VideoStudioProject } from '../../../shared/video-studio/video-studio-project'
import type {
  VideoEngineProcessDeps,
  VideoRenderEngineAdapter
} from '../engines/video-render-engine'
import type { GeneratedShot } from './generate-producer-narration'
import { reviseCodeAsset, type GeneratedMotionAsset } from './motion3d-asset-coder'
import type { GeneratedVideoAsset } from './motion3d-assets'
import type { Motion3dOpenMotionPreset } from './motion3d-openmotion-preset'
import { writeMotion3dProductionComposition } from './motion3d-production-composition'
import { checkStagedMotion3dComposition } from './motion3d-project-staging'
import type { Motion3dResearchDraft } from './motion3d-research-draft'
import { reviseSceneCode } from './motion3d-scene-coder'
import { clampShotLayout, fallbackSceneToJson } from './motion3d-scene-fallback'
import { splitMotionAssets, writeAllStagedAssets } from './motion3d-staged-assets'
import type { Motion3dVisualDefaults } from './motion3d-visual-style'
import {
  designProducerAssets,
  type ProducerScript,
  type VideoProducerRequest
} from './video-producer-planning'
import type { VideoProducerReferenceAnalysis } from './video-producer-reference'

const MAX_POST_CHECK_REPAIRS = 2

type PostCheckTarget =
  | { kind: 'asset'; assetId: string; message: string }
  | { kind: 'scene'; sceneIndex: number; message: string }

function extractErrorDetail(error: unknown): string {
  if (error instanceof Error && error.cause instanceof Error) {
    return error.cause.message
  }
  return error instanceof Error ? error.message : String(error)
}

function parsePostCheckTarget(detail: string): PostCheckTarget | null {
  const assetMatch = detail.match(/\basset:([a-z][a-z0-9_-]*):\s*([^;\n]+)/i)
  if (assetMatch) {
    return {
      kind: 'asset',
      assetId: assetMatch[1]!.toLowerCase(),
      message: assetMatch[2]!.trim()
    }
  }
  const sceneMatch = detail.match(/\bscene-(\d+):\s*([^;\n]+)/i)
  if (sceneMatch) {
    const sceneIndex = Number.parseInt(sceneMatch[1]!, 10) - 1
    if (Number.isInteger(sceneIndex) && sceneIndex >= 0) {
      return { kind: 'scene', sceneIndex, message: sceneMatch[2]!.trim() }
    }
  }
  return null
}

export async function runCheckWithTargetedRepair(params: {
  staged: string
  projectDir?: string
  project: VideoStudioProject
  plan: ProducerScript
  shots: GeneratedShot[]
  workingAssets: GeneratedMotionAsset[]
  workingFallbackAssets: GeneratedVideoAsset[]
  initialAssetFiles: string[]
  initialCompositionFiles: string[]
  request?: VideoProducerRequest
  preset?: Motion3dOpenMotionPreset
  visualDefaults?: Motion3dVisualDefaults
  research: Motion3dResearchDraft | null
  referenceAnalysis?: readonly VideoProducerReferenceAnalysis[]
  adapter: VideoRenderEngineAdapter
  deps: VideoEngineProcessDeps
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
    workingAssets,
    workingFallbackAssets,
    request,
    preset,
    visualDefaults,
    research,
    referenceAnalysis,
    adapter,
    deps,
    onLog,
    signal
  } = params
  let assetFiles = params.initialAssetFiles
  let compositionFiles = params.initialCompositionFiles
  let { codeAssets, jsonAssets, codeAssetIds } = splitMotionAssets(
    workingAssets,
    workingFallbackAssets
  )
  const maxCheckAttempts = Math.max(12, (shots.length + codeAssets.length) * 4 + 4)
  const repairCounts = new Map<string, number>()
  const fallbackScenes = new Set<number>()
  let layoutClamped = false

  const rewriteComposition = () =>
    writeMotion3dProductionComposition({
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

  for (let attempt = 0; attempt < maxCheckAttempts; attempt += 1) {
    try {
      const verified = await checkStagedMotion3dComposition({
        staged,
        adapter,
        deps,
        signal,
        research,
        onLog
      })
      return { verified, assetFiles, compositionFiles }
    } catch (checkError) {
      signal.throwIfAborted()
      const detail = extractErrorDetail(checkError)
      const target = request ? parsePostCheckTarget(detail) : null

      if (target?.kind === 'asset') {
        const assetIndex = workingAssets.findIndex(
          (item) => item.mode === 'code' && item.id === target.assetId
        )
        const currentAsset = assetIndex === -1 ? undefined : workingAssets[assetIndex]
        if (!currentAsset || currentAsset.mode !== 'code') {
          throw checkError
        }
        const key = `asset:${target.assetId}`
        const rounds = repairCounts.get(key) ?? 0
        let fellBackOnRepairError = false
        if (rounds < MAX_POST_CHECK_REPAIRS) {
          repairCounts.set(key, rounds + 1)
          onLog?.(
            `[check] Repairing code asset "${target.assetId}" (round ${rounds + 1}/${MAX_POST_CHECK_REPAIRS}): ${target.message}`
          )
          try {
            workingAssets[assetIndex] = await reviseCodeAsset({
              request: request!,
              asset: currentAsset,
              plan,
              errorDetail: target.message,
              signal
            })
            ;({ codeAssets, jsonAssets, codeAssetIds } = splitMotionAssets(
              workingAssets,
              workingFallbackAssets
            ))
            assetFiles = await writeAllStagedAssets(staged, codeAssets, jsonAssets)
            continue
          } catch (repairErr) {
            signal.throwIfAborted()
            onLog?.(
              `[check] Code asset "${target.assetId}" targeted repair failed (${extractErrorDetail(repairErr)}); falling back to JSON…`
            )
            fellBackOnRepairError = true
          }
        }
        if (rounds >= MAX_POST_CHECK_REPAIRS || fellBackOnRepairError) {
          onLog?.(
            `[check] Falling back code asset "${target.assetId}" to procedural JSON after ${rounds} targeted repair round(s)`
          )
          const builtAssets = await designProducerAssets(
            request!,
            {
              ...plan,
              shots: [
                {
                  heading: target.assetId,
                  narration: target.assetId,
                  action: target.assetId,
                  assetIds: [target.assetId],
                  evidence: [1],
                  transitionIn: 'cut'
                }
              ]
            },
            signal,
            { projectDir }
          )
          const builtAsset = builtAssets.find((item) => item.id === target.assetId)
          if (!builtAsset) {
            throw checkError
          }
          workingAssets[assetIndex] = { mode: 'json-fallback', asset: builtAsset }
          ;({ codeAssets, jsonAssets, codeAssetIds } = splitMotionAssets(
            workingAssets,
            workingFallbackAssets
          ))
          assetFiles = await writeAllStagedAssets(staged, codeAssets, jsonAssets)
          compositionFiles = await rewriteComposition()
          continue
        }
      }

      if (target?.kind === 'scene') {
        const { sceneIndex, message } = target
        const shot = shots[sceneIndex]
        if (
          shot &&
          shot.visualMode !== 'json-fallback' &&
          shot.sceneCode &&
          !fallbackScenes.has(sceneIndex)
        ) {
          const key = `scene-${sceneIndex + 1}`
          const rounds = repairCounts.get(key) ?? 0
          let fellBackOnRepairError = false
          if (rounds < MAX_POST_CHECK_REPAIRS) {
            repairCounts.set(key, rounds + 1)
            onLog?.(
              `[check] Repairing ${key} code module (round ${rounds + 1}/${MAX_POST_CHECK_REPAIRS}): ${message}`
            )
            try {
              const revisedSceneCode = await reviseSceneCode({
                request: request!,
                shot,
                sceneIndex,
                assets: workingAssets,
                previous: shot.sceneCode,
                feedback: [message],
                narrationSeconds: shot.audioSeconds,
                durationSeconds: shot.durationSeconds,
                captions: shot.captions,
                signal
              })
              shots[sceneIndex] = { ...shot, sceneCode: revisedSceneCode }
              compositionFiles = await rewriteComposition()
              continue
            } catch (repairErr) {
              signal.throwIfAborted()
              onLog?.(
                `[check] ${key} targeted repair failed (${extractErrorDetail(repairErr)}); falling back to JSON…`
              )
              fellBackOnRepairError = true
            }
          }
          if (rounds >= MAX_POST_CHECK_REPAIRS || fellBackOnRepairError) {
            fallbackScenes.add(sceneIndex)
            onLog?.(
              `[check] Falling back ONLY ${key} to procedural JSON after ${rounds} targeted repair round(s)`
            )
            const { extraAssets, motion } = await fallbackSceneToJson({
              request: request!,
              shot,
              jsonAssets,
              priorMotion: shots[sceneIndex - 1]?.motion,
              plan,
              projectDir,
              signal
            })
            workingFallbackAssets.push(...extraAssets)
            ;({ codeAssets, jsonAssets, codeAssetIds } = splitMotionAssets(
              workingAssets,
              workingFallbackAssets
            ))
            assetFiles = await writeAllStagedAssets(staged, codeAssets, jsonAssets)
            shots[sceneIndex] = {
              ...shot,
              visualMode: 'json-fallback',
              sceneCode: undefined,
              motion,
              engineReason:
                'Scene fell back to procedural JSON after post-check runtime repair failed.'
            }
            compositionFiles = await rewriteComposition()
            continue
          }
        }
      }

      if (!layoutClamped && /overlap|clip|overflow|bounds|contrast/i.test(detail)) {
        layoutClamped = true
        onLog?.('[check] Applying automatic layout clamp repair (headings, dataCards, callouts)…')
        for (let i = 0; i < shots.length; i += 1) {
          shots[i] = clampShotLayout(shots[i]!)
        }
        compositionFiles = await rewriteComposition()
        continue
      }

      throw checkError
    }
  }

  throw new Error('video_studio_auto_3d_composition_failed')
}
