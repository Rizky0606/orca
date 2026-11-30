import {
  DEFAULT_STORYBOARD_AUDIO_MIX,
  type StoryboardAudioMix
} from '../../shared/video-studio/video-studio-audio-mix'
import type { StoryboardFrontmatter } from '../../shared/video-studio/video-studio-storyboard-contract'
import type { VideoEngineProcessDeps } from './engines/video-render-engine'
import { escapeHtml } from './video-studio-document-seeds'
import {
  probeStoryboardAudioDuration,
  storyboardAudioSrc
} from './video-studio-storyboard-narration'

type NarrationSpan = { start: number; end: number }
type VolumePoint = { t: number; v: number }

export function resolveStoryboardAudioMix({ audioMix, extra }: StoryboardFrontmatter) {
  if (extra && Object.hasOwn(extra, 'audio_mix')) {
    throw new Error('video_studio_storyboard_mix_invalid')
  }
  return audioMix ?? DEFAULT_STORYBOARD_AUDIO_MIX
}

function duckingPoints(spans: readonly NarrationSpan[], duration: number): VolumePoint[] {
  const attack = 0.15
  const release = 0.25
  const reducedVolume = 0.3
  const windows: NarrationSpan[] = []
  for (const { start, end } of spans) {
    if (start - attack >= duration) {
      break
    }
    const previous = windows.at(-1)
    if (previous && start - attack <= previous.end + release) {
      previous.end = end
    } else {
      windows.push({ start, end })
    }
  }
  const points: VolumePoint[] = []
  for (const { start, end } of windows) {
    const attackStart = Math.max(0, start - attack)
    if (start > 0) {
      points.push({ t: attackStart, v: 1 })
    }
    if (start >= duration) {
      const progress = (duration - attackStart) / (start - attackStart)
      points.push({ t: duration, v: 1 - (1 - reducedVolume) * progress })
      break
    }
    points.push({ t: start, v: reducedVolume })
    if (end >= duration) {
      break
    }
    points.push({ t: end, v: reducedVolume })
    const releaseEnd = end + release
    points.push({
      t: Math.min(releaseEnd, duration),
      v:
        releaseEnd <= duration
          ? 1
          : reducedVolume + (1 - reducedVolume) * ((duration - end) / release)
    })
  }
  return points
}

export async function renderStoryboardMusic(
  projectDir: string,
  mix: StoryboardAudioMix,
  storyboardDuration: number,
  narration: readonly NarrationSpan[],
  deps: VideoEngineProcessDeps
): Promise<string[]> {
  if (!mix.musicFile || !mix.musicVolume) {
    return []
  }
  const duration = Math.min(
    storyboardDuration,
    await probeStoryboardAudioDuration(projectDir, mix.musicFile, deps)
  )
  const points = mix.duckDuringNarration ? duckingPoints(narration, duration) : []
  const src = storyboardAudioSrc(mix.musicFile)
  const clips: string[] = []
  // HyperFrames caps each automation lane at 512 points.
  const maxPoints = 512
  let start = 0
  for (let offset = 0; offset < Math.max(1, points.length - 1); offset += maxPoints - 1) {
    const lane = points.slice(offset, offset + maxPoints)
    const hasMore = offset + maxPoints < points.length
    const end = hasMore ? lane[maxPoints - 1].t : duration
    const automation = lane.length
      ? ` data-automation="${escapeHtml(
          JSON.stringify({
            version: 1,
            lanes: [{ target: 'volume', points: lane.map(({ t, v }) => ({ t: t - start, v })) }]
          })
        )}"`
      : ''
    const id = offset === 0 ? 'storyboard-music' : `storyboard-music-${clips.length + 1}`
    clips.push(
      `      <audio id="${id}" src="./${src}" data-start="${start}" data-duration="${end - start}" data-media-start="${start}" data-track-index="3" data-volume="${mix.musicVolume}"${automation}></audio>`
    )
    start = end
  }
  return clips
}
