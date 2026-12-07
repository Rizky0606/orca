import type { StoryBeatType } from '../../../shared/video-studio/video-studio-generation-contract'
import {
  VideoStudioProductionPlanSchema,
  type VideoStudioProductionPlan
} from '../../../shared/video-studio/video-studio-production-plan'
import {
  videoStudioDimensionsForAspectRatio,
  type VideoStudioEngine,
  type VideoStudioProject
} from '../../../shared/video-studio/video-studio-project'
import { generatedCodeAssetPath } from './motion3d-asset-coder'
import { generatedVideoAssetPath, type GeneratedSceneMotion } from './motion3d-assets'
import type { Motion3dOpenMotionPreset } from './motion3d-openmotion-preset'
import { generatedSceneCodePath, type GeneratedSceneCode } from './motion3d-scene-coder'
import type { ShotTransition } from './motion3d-stage-spec'
import type { NarrationCue } from './producer-narration-cues'

export type Motion3dShot = {
  heading: string
  narration: string
  transitionIn?: ShotTransition
  beat?: StoryBeatType
  assetIds?: readonly string[]
  visualMode?: 'code' | 'json-fallback'
  sceneCode?: GeneratedSceneCode
  motion?: GeneratedSceneMotion
  engineReason?: string
  durationSeconds: number
  audioSeconds: number
  captions?: readonly NarrationCue[]
  audioExtension?: 'wav' | 'mp3'
  engine?: VideoStudioEngine
}

export function isCodeSceneShot(shot: Motion3dShot): boolean {
  return shot.visualMode !== 'json-fallback' && Boolean(shot.sceneCode)
}

export function shotHud(shot: Motion3dShot) {
  return isCodeSceneShot(shot) ? shot.sceneCode!.hud : shot.motion
}

export function createMotion3dProductionPlan(
  project: VideoStudioProject,
  shots: readonly Motion3dShot[],
  preset?: Motion3dOpenMotionPreset,
  codeAssetIds?: readonly string[]
): VideoStudioProductionPlan {
  const { fps, durationSeconds } = project
  const totalFrames = durationSeconds * fps
  const codeSet = new Set(codeAssetIds ?? [])
  let startFrame = 0
  const scenes = shots.map((shot, index) => {
    const sceneId = `scene-${index + 1}`
    const durationFrames =
      index === shots.length - 1 ? totalFrames - startFrame : Math.round(shot.durationSeconds * fps)
    const isCodeScene = isCodeSceneShot(shot)
    const visualMode = shot.visualMode ?? (isCodeScene ? 'code' : undefined)
    const assetFiles = isCodeScene
      ? shot.assetIds?.length
        ? [
            ...new Set(
              shot.assetIds.map((assetId) =>
                codeSet.has(assetId)
                  ? generatedCodeAssetPath(assetId)
                  : generatedVideoAssetPath(assetId)
              )
            )
          ]
        : codeSet.size > 0
          ? [...codeSet].slice(0, 12).map(generatedCodeAssetPath)
          : undefined
      : shot.motion
        ? [...new Set(shot.motion.assets.map(({ assetId }) => generatedVideoAssetPath(assetId)))]
        : undefined
    const scene = {
      sceneId,
      engine: shot.engine ?? 'hyperframes',
      startFrame,
      durationFrames,
      compositionFile: `compositions/${sceneId}.html`,
      ...(assetFiles?.length ? { assetFiles } : {}),
      ...(visualMode ? { visualMode } : {}),
      ...(isCodeScene ? { sceneCodeFile: generatedSceneCodePath(index) } : {}),
      ...(shot.engineReason ? { engineReason: shot.engineReason } : {}),
      ...(shot.engine === 'remotion'
        ? { renderedVisualFile: `assets/video/${sceneId}.mp4` }
        : preset
          ? { openMotionPresetFile: preset.path }
          : {}),
      narrationFile: `assets/audio/${sceneId}.${shot.audioExtension === 'mp3' ? 'mp3' : 'wav'}`
    }
    startFrame += durationFrames
    return scene
  })
  return VideoStudioProductionPlanSchema.parse({
    schemaVersion: 1,
    producer: true,
    fps,
    ...videoStudioDimensionsForAspectRatio(project.aspectRatio),
    totalFrames,
    scenes
  })
}
