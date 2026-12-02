import { readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { VideoStudioGeneration } from '../../../shared/video-studio/video-studio-generation-contract'
import type { VideoEngineProcessDeps } from '../engines/video-render-engine'
import { probeStoryboardAudioDuration } from '../video-studio-storyboard-narration'
import type { Motion3dShot } from './motion3d-composition'
import {
  getGeminiNarrationCues,
  resolveGeminiProducerVoice,
  writeGeminiNarration
} from './gemini-producer-voice'
import { parseProducerNarrationCues } from './producer-narration-cues'
import type { ProducerScript, ProducerShot } from './video-producer-planning'

export type GeneratedShot = ProducerShot & Motion3dShot

export async function resolveProducerVoice(
  deps: VideoEngineProcessDeps,
  narration?: VideoStudioGeneration['narration']
) {
  if (narration?.provider === 'gemini') {
    return resolveGeminiProducerVoice(deps, narration.voice ?? 'Charon')
  }
  const program = await deps.resolveCommand('edge-tts')
  if (!program) {
    throw new Error('video_studio_auto_3d_voice_missing')
  }
  return { provider: 'edge' as const, program }
}

export async function generateProducerNarration(params: {
  directory: string
  plan: ProducerScript
  fps: number
  voice: Awaited<ReturnType<typeof resolveProducerVoice>>
  ffmpeg: string
  deps: VideoEngineProcessDeps
  signal: AbortSignal
}) {
  const { directory, plan, fps, voice, ffmpeg, deps, signal } = params
  const input = join(directory, 'narration.txt')
  const subtitles = join(directory, 'narration.srt')
  const shots: GeneratedShot[] = []
  for (const [index, shot] of plan.shots.entries()) {
    signal.throwIfAborted()
    const audioExtension = voice.provider === 'gemini' ? 'wav' : 'mp3'
    const audio = `assets/audio/scene-${index + 1}.${audioExtension}`
    const audioPath = join(directory, audio)
    if (voice.provider === 'gemini') {
      await writeGeminiNarration({
        text: shot.narration,
        language: plan.language,
        voice: voice.voice,
        output: audioPath,
        signal
      })
    } else {
      await writeFile(input, shot.narration, 'utf8')
      const result = await deps.runProcess({
        program: voice.program,
        args: [
          '--voice',
          plan.language === 'id' ? 'id-ID-GadisNeural' : 'en-US-AriaNeural',
          '--file',
          input,
          '--write-media',
          audioPath,
          '--write-subtitles',
          subtitles
        ],
        timeoutMs: 60_000,
        signal
      })
      if (result.code !== 0 || result.timedOut) {
        throw new Error('video_studio_auto_3d_voice_failed')
      }
    }
    const fullDuration = await probeStoryboardAudioDuration(directory, audio, deps)
    const scan = await deps.runProcess({
      program: ffmpeg,
      args: [
        '-nostdin',
        '-hide_banner',
        '-protocol_whitelist',
        'file',
        '-f',
        audioExtension,
        '-i',
        audioPath,
        '-af',
        'silencedetect=n=-50dB:d=0.3',
        '-f',
        'null',
        '-'
      ],
      timeoutMs: 10_000,
      signal
    })
    const tail = [
      ...scan.stderr.matchAll(/silence_start: ([\d.]+)\r?\n[^\r\n]*silence_end: ([\d.]+)/g)
    ].at(-1)
    const tailStart = Number(tail?.[1])
    const tailEnd = Number(tail?.[2])
    const audioSeconds =
      scan.code === 0 && tailStart > 0.3 && Math.abs(tailEnd - fullDuration) < 0.12
        ? Math.min(fullDuration, tailStart + 0.15)
        : fullDuration
    const captions =
      voice.provider === 'gemini'
        ? await getGeminiNarrationCues({
            voice,
            text: shot.narration,
            language: plan.language,
            audio: audioPath,
            duration: audioSeconds,
            directory,
            ffmpeg,
            deps,
            signal
          })
        : parseProducerNarrationCues(await readFile(subtitles, 'utf8'), audioSeconds)
    shots.push({
      ...shot,
      audioSeconds,
      audioExtension,
      captions,
      durationSeconds: Math.ceil((audioSeconds + 0.3) * fps) / fps
    })
  }
  const scratch =
    voice.provider === 'edge'
      ? [input, subtitles]
      : [join(directory, 'whisper-narration.wav'), join(directory, 'whisper-narration.json')]
  await Promise.all(scratch.map((path) => rm(path)))
  return shots
}
