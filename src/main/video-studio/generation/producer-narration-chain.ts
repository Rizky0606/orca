import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import type { VideoEngineProcessDeps } from '../engines/video-render-engine'
import {
  getGeminiNarrationCues,
  resolveGeminiProducerVoice,
  writeGeminiNarration,
  type GeminiProducerVoice
} from './gemini-producer-voice'
import {
  createEdgeNarrationProvider,
  createKokoroNarrationProvider,
  measureAudioSpeakingDuration
} from './producer-local-narration-providers'
import { buildProportionalPhraseCues } from './producer-narration-cues'
import type {
  CachedNarrationResult,
  GeminiDailyQuotaTracker,
  NarrationProviderId,
  ProducerTtsConfig
} from './producer-narration-cache'

export { measureAudioSpeakingDuration }

export type NarrationSynthesizeOptions = {
  language: 'id' | 'en'
  directory: string
  sceneIndex: number
  totalScenes: number
  ffmpeg: string
  signal: AbortSignal
  voiceOverride?: string
}

export type NarrationSynthesizeResult = CachedNarrationResult

export type NarrationProvider = {
  readonly id: NarrationProviderId
  probe: () => Promise<{ available: boolean; reason?: string }>
  supportsLanguage: (language: 'id' | 'en') => boolean
  cacheParams: (language: 'id' | 'en', voiceOverride?: string) => Record<string, unknown>
  synthesize: (text: string, opts: NarrationSynthesizeOptions) => Promise<NarrationSynthesizeResult>
}

function createGeminiProvider(
  deps: VideoEngineProcessDeps,
  config: ProducerTtsConfig,
  quotaTracker: GeminiDailyQuotaTracker,
  defaultVoice?: GeminiProducerVoice
): NarrationProvider {
  let resolved: Awaited<ReturnType<typeof resolveGeminiProducerVoice>> | null = null
  const overrides = {
    endpoint: config.gemini.endpoint,
    model: config.gemini.model,
    styles: config.gemini.styles,
    whisperModelPath: config.gemini.whisperModelPath
  }
  return {
    id: 'gemini',
    supportsLanguage: () => true,
    cacheParams: (language, voiceOverride) => ({
      voice: voiceOverride ?? defaultVoice ?? config.gemini.voices[language],
      model: config.gemini.model,
      style: config.gemini.styles[language]
    }),
    async probe() {
      if (await quotaTracker.isExhausted()) {
        return { available: false, reason: 'video_studio_gemini_quota' }
      }
      try {
        resolved = await resolveGeminiProducerVoice(
          deps,
          defaultVoice ?? config.gemini.voices.en,
          overrides
        )
        return { available: true }
      } catch (error) {
        return {
          available: false,
          reason: error instanceof Error ? error.message : 'video_studio_gemini_voice_failed'
        }
      }
    },
    async synthesize(text, opts) {
      if (await quotaTracker.isExhausted()) {
        throw new Error('video_studio_gemini_quota')
      }
      const voiceName = (opts.voiceOverride ??
        defaultVoice ??
        config.gemini.voices[opts.language]) as GeminiProducerVoice
      const active = resolved ?? (await resolveGeminiProducerVoice(deps, voiceName, overrides))
      resolved = active
      const audioRelativePath = `assets/audio/scene-${opts.sceneIndex + 1}.wav`
      const audioPath = join(opts.directory, audioRelativePath)
      try {
        await writeGeminiNarration({
          text,
          language: opts.language,
          voice: voiceName,
          output: audioPath,
          signal: opts.signal,
          endpoint: active.endpoint,
          model: active.ttsModel,
          style: active.styles[opts.language]
        })
      } catch (error) {
        if (error instanceof Error && error.message === 'video_studio_gemini_quota') {
          await quotaTracker.recordQuotaExceeded()
        }
        throw error
      }
      const audioSeconds = await measureAudioSpeakingDuration({
        directory: opts.directory,
        audioRelativePath,
        audioPath,
        audioExtension: 'wav',
        ffmpeg: opts.ffmpeg,
        deps,
        signal: opts.signal
      })
      let cues: CachedNarrationResult['cues']
      try {
        cues = await getGeminiNarrationCues({
          voice: { ...active, voice: voiceName },
          text,
          language: opts.language,
          audio: audioPath,
          duration: audioSeconds,
          directory: opts.directory,
          ffmpeg: opts.ffmpeg,
          deps,
          signal: opts.signal
        })
      } catch (error) {
        opts.signal.throwIfAborted()
        if (error instanceof Error && error.message !== 'video_studio_gemini_alignment_failed') {
          throw error
        }
        cues = buildProportionalPhraseCues(text, audioSeconds)
      }
      await Promise.all([
        rm(join(opts.directory, 'whisper-narration.wav'), { force: true }),
        rm(join(opts.directory, 'whisper-narration.json'), { force: true })
      ])
      return {
        provider: 'gemini',
        audioRelativePath,
        audioExtension: 'wav',
        audioSeconds,
        cues,
        cached: false
      }
    }
  }
}

export function buildNarrationProviders(params: {
  deps: VideoEngineProcessDeps
  config: ProducerTtsConfig
  quotaTracker: GeminiDailyQuotaTracker
  geminiVoice?: GeminiProducerVoice
}): Record<NarrationProviderId, NarrationProvider> {
  return {
    gemini: createGeminiProvider(
      params.deps,
      params.config,
      params.quotaTracker,
      params.geminiVoice
    ),
    edge: createEdgeNarrationProvider(params.deps, params.config),
    kokoro: createKokoroNarrationProvider(params.deps, params.config)
  }
}

export function shouldUseGeminiForScene(
  selectiveMode: ProducerTtsConfig['gemini']['selectiveMode'],
  sceneIndex: number,
  totalScenes: number
): boolean {
  return selectiveMode === 'all' || sceneIndex === 0 || sceneIndex === totalScenes - 1
}

const FALLBACKABLE_TTS_CODES = new Set([
  'video_studio_gemini_quota',
  'video_studio_gemini_voice_failed',
  'video_studio_gemini_key_rejected',
  'video_studio_gemini_key_missing',
  'video_studio_gemini_whisper_missing',
  'video_studio_gemini_alignment_failed',
  'video_studio_auto_3d_voice_failed',
  'video_studio_auto_3d_voice_missing',
  'video_studio_tts_failed',
  'video_studio_tts_dependencies_missing'
])

export function isFallbackableTtsError(error: unknown): boolean {
  return !(error instanceof Error) || FALLBACKABLE_TTS_CODES.has(error.message)
}
