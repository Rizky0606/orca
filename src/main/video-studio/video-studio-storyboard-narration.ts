import { stat } from 'node:fs/promises'
import { join } from 'node:path'
import { storyboardAudioFormat } from '../../shared/video-studio/video-studio-audio-mix'
import type { SceneSpec } from '../../shared/video-studio/video-studio-storyboard-contract'
import type { VideoEngineProcessDeps } from './engines/video-render-engine'
import { escapeHtml } from './video-studio-document-seeds'
import { resolveCanonicalRoot, resolveContainedPath } from './video-studio-path-containment'

const audioInvalid = 'video_studio_storyboard_audio_invalid'

export type NarrationCaption = {
  id: string
  start: number
  end: number
  text: string
}

export async function probeStoryboardAudioDuration(
  projectDir: string,
  file: string,
  deps: VideoEngineProcessDeps
): Promise<number> {
  const container = storyboardAudioFormat(file)
  if (!container) {
    throw new Error(audioInvalid)
  }
  const root = await resolveCanonicalRoot(projectDir, audioInvalid)
  const path = await resolveContainedPath(root, file, audioInvalid)
  if (path !== join(root, ...file.split('/'))) {
    throw new Error(audioInvalid)
  }
  const info = await stat(path).catch(() => null)
  if (!info?.isFile()) {
    throw new Error(audioInvalid)
  }
  const ffprobe = await deps.resolveCommand('ffprobe')
  if (!ffprobe) {
    throw new Error('video_studio_storyboard_audio_probe_missing')
  }
  const result = await deps.runProcess({
    program: ffprobe,
    args: [
      '-v',
      'error',
      '-protocol_whitelist',
      'file',
      '-f',
      container,
      '-select_streams',
      'a:0',
      '-show_entries',
      'stream=duration',
      '-of',
      'default=noprint_wrappers=1:nokey=1',
      path
    ],
    timeoutMs: 10_000
  })
  const audioDuration = Number(result.stdout.trim())
  if (result.code !== 0 || !Number.isFinite(audioDuration) || audioDuration <= 0) {
    throw new Error(audioInvalid)
  }
  return audioDuration
}

export async function getNarrationDuration(
  projectDir: string,
  file: string,
  sceneDuration: number,
  deps: VideoEngineProcessDeps
): Promise<number> {
  const audioDuration = await probeStoryboardAudioDuration(projectDir, file, deps)
  if (audioDuration - sceneDuration > (storyboardAudioFormat(file) === 'mp3' ? 0.05 : 0.001)) {
    throw new Error('video_studio_storyboard_audio_too_long')
  }
  return Math.min(sceneDuration, audioDuration)
}

export function storyboardAudioSrc(file: string): string {
  return escapeHtml(file.split('/').map(encodeURIComponent).join('/'))
}

export async function readStoryboardNarration(
  projectDir: string,
  frame: SceneSpec,
  sceneDuration: number,
  start: number,
  deps: VideoEngineProcessDeps,
  volume: number
): Promise<{ audioHtml: string; audibleEnd?: number; caption?: NarrationCaption }> {
  const file = frame.voiceoverFile
  let duration = sceneDuration
  let audioHtml = ''
  if (file) {
    duration = await getNarrationDuration(projectDir, file, sceneDuration, deps)
    if (volume > 0) {
      audioHtml = `<audio id="narration-${frame.sceneId}" src="../${storyboardAudioSrc(file)}" data-start="0" data-duration="${duration}" data-track-index="1" data-volume="${volume}"></audio>`
    }
  }
  const text = frame.voiceover?.replace(/\s+/g, ' ').trim()
  return {
    audioHtml,
    ...(audioHtml ? { audibleEnd: start + duration } : {}),
    ...(text ? { caption: { id: frame.sceneId, start, end: start + duration, text } } : {})
  }
}

function formatCaptionTime(milliseconds: number): string {
  return new Date(milliseconds).toISOString().slice(11, 23)
}

export function formatStoryboardCaptions(captions: readonly NarrationCaption[]): string {
  const cues = captions.flatMap(({ id, start, end, text }) => {
    const startMs = Math.round(start * 1000)
    const endMs = Math.round(end * 1000)
    return endMs > startMs
      ? [
          `${id}\n${formatCaptionTime(startMs)} --> ${formatCaptionTime(endMs)}\n${escapeHtml(text)}\n`
        ]
      : []
  })
  return `WEBVTT\n\n${cues.join('\n')}`
}
