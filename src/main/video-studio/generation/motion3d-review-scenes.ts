import type { GeneratedShot } from './generate-producer-narration'
import type { CreativeReviewScene } from './video-studio-creative-qa'

export function motion3dReviewScenes(
  shots: readonly GeneratedShot[],
  fps: number
): CreativeReviewScene[] {
  let startFrame = 0
  return shots.map((shot, index) => {
    const durationFrames = Math.round(shot.durationSeconds * fps)
    const beats =
      shot.visualMode !== 'json-fallback' && shot.sceneCode
        ? shot.sceneCode.beats
        : shot.motion?.beats
    const scene = {
      sceneId: `scene-${index + 1}`,
      startSeconds: startFrame / fps,
      durationSeconds: durationFrames / fps,
      narration: shot.narration,
      action: shot.action,
      usesFallbackMotion: !shot.sceneCode && Boolean(shot.motion),
      actionTimes: beats
        ?.map(({ at }) => Math.round(at * (durationFrames - 1)) / fps)
        .filter((time) => time > 0)
    }
    startFrame += durationFrames
    return scene
  })
}
