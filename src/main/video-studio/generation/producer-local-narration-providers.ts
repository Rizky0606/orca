import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import {
  VoiceProfileSchema,
  type VoiceProfile
} from '../../../shared/video-studio/video-studio-voice-profile'
import { resolveVerifiedHyperFramesInvocation } from '../engines/hyperframes-environment-probe'
import { synthesizeKokoroNarration } from '../engines/kokoro-narration'
import type { VideoEngineProcessDeps } from '../engines/video-render-engine'
import { probeStoryboardAudioDuration } from '../video-studio-storyboard-narration'
import { tryAlignAudioWithWhisper } from './gemini-producer-alignment'
import type { ProducerTtsConfig } from './producer-narration-cache'
import type { NarrationProvider } from './producer-narration-chain'
import {
  expandCueToWordTimings,
  groupWordCuesIntoPhrases,
  parseProducerNarrationCues,
  type NarrationCue
} from './producer-narration-cues'

export async function measureAudioSpeakingDuration(params: {
  directory: string
  audioRelativePath: string
  audioPath: string
  audioExtension: 'wav' | 'mp3'
  ffmpeg: string
  deps: VideoEngineProcessDeps
  signal: AbortSignal
}): Promise<number> {
  const { directory, audioRelativePath, audioPath, audioExtension, ffmpeg, deps, signal } = params
  const fullDuration = await probeStoryboardAudioDuration(directory, audioRelativePath, deps)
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
  return scan.code === 0 && tailStart > 0.3 && Math.abs(tailEnd - fullDuration) < 0.12
    ? Math.min(fullDuration, tailStart + 0.15)
    : fullDuration
}

const EDGE_TTS_MAX_ATTEMPTS = 3

function waitMsWithAbort(ms: number, signal: AbortSignal): Promise<void> {
  if (ms <= 0) {
    signal.throwIfAborted()
    return Promise.resolve()
  }
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(signal.reason ?? new Error('Aborted'))
      return
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    const onAbort = () => {
      clearTimeout(timer)
      reject(signal.reason ?? new Error('Aborted'))
    }
    signal.addEventListener('abort', onAbort, { once: true })
  })
}

export function createEdgeNarrationProvider(
  deps: VideoEngineProcessDeps,
  config: ProducerTtsConfig
): NarrationProvider {
  let program: string | null = null
  return {
    id: 'edge',
    supportsLanguage: () => true,
    cacheParams: (language, voiceOverride) => ({
      voice: voiceOverride ?? config.edge.voices[language],
      rate: config.edge.rate ?? '+0%'
    }),
    async probe() {
      program = await deps.resolveCommand('edge-tts')
      return program
        ? { available: true }
        : { available: false, reason: 'video_studio_auto_3d_voice_missing' }
    },
    async synthesize(text, opts) {
      const bin = program ?? (await deps.resolveCommand('edge-tts'))
      if (!bin) {
        throw new Error('video_studio_auto_3d_voice_missing')
      }
      const input = join(opts.directory, `narration-${opts.sceneIndex + 1}.txt`)
      const subtitles = join(opts.directory, `narration-${opts.sceneIndex + 1}.srt`)
      const audioRelativePath = `assets/audio/scene-${opts.sceneIndex + 1}.mp3`
      const audioPath = join(opts.directory, audioRelativePath)
      const voiceName = opts.voiceOverride ?? config.edge.voices[opts.language]
      const args = [
        '--voice',
        voiceName,
        '--file',
        input,
        '--write-media',
        audioPath,
        '--write-subtitles',
        subtitles
      ]
      if (config.edge.rate) {
        args.push('--rate', config.edge.rate)
      }
      await writeFile(input, text, 'utf8')
      try {
        let lastStderr = ''
        let succeeded = false
        for (let attempt = 1; attempt <= EDGE_TTS_MAX_ATTEMPTS; attempt += 1) {
          opts.signal.throwIfAborted()
          const result = await deps.runProcess({
            program: bin,
            args,
            timeoutMs: 60_000,
            signal: opts.signal
          })
          if (result.code === 0 && !result.timedOut) {
            succeeded = true
            break
          }
          lastStderr = (result.stderr || result.stdout || '').trim().slice(0, 240)
          if (attempt < EDGE_TTS_MAX_ATTEMPTS) {
            await waitMsWithAbort(attempt * 1500, opts.signal)
          }
        }
        if (!succeeded) {
          throw new Error('video_studio_auto_3d_voice_failed', {
            cause: lastStderr ? new Error(lastStderr) : undefined
          })
        }
        const audioSeconds = await measureAudioSpeakingDuration({
          directory: opts.directory,
          audioRelativePath,
          audioPath,
          audioExtension: 'mp3',
          ffmpeg: opts.ffmpeg,
          deps,
          signal: opts.signal
        })
        const rawSubtitles = await readFile(subtitles, 'utf8').catch(() => '')
        const parsedSrtCues = rawSubtitles.trim()
          ? groupWordCuesIntoPhrases(parseProducerNarrationCues(rawSubtitles, audioSeconds))
          : []
        const whisperCues =
          parsedSrtCues.length > 0
            ? null
            : await tryAlignAudioWithWhisper({
                text,
                language: opts.language,
                audioPath,
                audioExtension: 'mp3',
                duration: audioSeconds,
                directory: opts.directory,
                ffmpeg: opts.ffmpeg,
                deps,
                whisperModelPath: config.gemini.whisperModelPath,
                signal: opts.signal
              })
        const baseCue: NarrationCue = { start: 0, end: audioSeconds, text }
        const cues =
          parsedSrtCues.length > 0
            ? parsedSrtCues
            : (whisperCues ?? [{ ...baseCue, words: expandCueToWordTimings(baseCue) }])
        return {
          provider: 'edge',
          audioRelativePath,
          audioExtension: 'mp3',
          audioSeconds,
          cues,
          cached: false
        }
      } finally {
        await Promise.all([rm(input, { force: true }), rm(subtitles, { force: true })])
      }
    }
  }
}

export function createKokoroNarrationProvider(
  deps: VideoEngineProcessDeps,
  config: ProducerTtsConfig
): NarrationProvider {
  return {
    id: 'kokoro',
    supportsLanguage: (language) =>
      language === 'en' || (config.kokoro.allowIndonesian && Boolean(config.kokoro.voices.id)),
    cacheParams: (language, voiceOverride) => ({
      voice:
        voiceOverride ??
        (language === 'id'
          ? (config.kokoro.voices.id ?? config.kokoro.voices.en)
          : config.kokoro.voices.en),
      speed: config.kokoro.speed
    }),
    async probe() {
      try {
        await resolveVerifiedHyperFramesInvocation(deps, process.cwd(), false)
        return { available: true }
      } catch (error) {
        return {
          available: false,
          reason: error instanceof Error ? error.message : 'video_studio_tts_dependencies_missing'
        }
      }
    },
    async synthesize(text, opts) {
      if (!this.supportsLanguage(opts.language)) {
        throw new Error('video_studio_tts_dependencies_missing')
      }
      const parsedOverride = opts.voiceOverride
        ? VoiceProfileSchema.shape.voice.safeParse(opts.voiceOverride)
        : null
      const voiceName: VoiceProfile['voice'] =
        (parsedOverride?.success ? parsedOverride.data : undefined) ??
        (opts.language === 'id'
          ? (config.kokoro.voices.id ?? config.kokoro.voices.en)
          : config.kokoro.voices.en)
      const audioBytes = await synthesizeKokoroNarration(
        deps,
        { text, duration: 60 },
        { voice: voiceName, speed: config.kokoro.speed }
      )
      const audioRelativePath = `assets/audio/scene-${opts.sceneIndex + 1}.wav`
      const audioPath = join(opts.directory, audioRelativePath)
      await mkdir(dirname(audioPath), { recursive: true })
      await writeFile(audioPath, audioBytes)
      const audioSeconds = await measureAudioSpeakingDuration({
        directory: opts.directory,
        audioRelativePath,
        audioPath,
        audioExtension: 'wav',
        ffmpeg: opts.ffmpeg,
        deps,
        signal: opts.signal
      })
      const whisperCues = await tryAlignAudioWithWhisper({
        text,
        language: opts.language,
        audioPath,
        audioExtension: 'wav',
        duration: audioSeconds,
        directory: opts.directory,
        ffmpeg: opts.ffmpeg,
        deps,
        whisperModelPath: config.gemini.whisperModelPath,
        signal: opts.signal
      })
      const baseCue: NarrationCue = { start: 0, end: audioSeconds, text }
      return {
        provider: 'kokoro',
        audioRelativePath,
        audioExtension: 'wav',
        audioSeconds,
        cues: whisperCues ?? [{ ...baseCue, words: expandCueToWordTimings(baseCue) }],
        cached: false
      }
    }
  }
}
