import { join } from 'node:path'
import type { VideoStudioGeneration } from '../../../shared/video-studio/video-studio-generation-contract'
import type { VideoEngineProcessDeps } from '../engines/video-render-engine'
import type { Motion3dShot } from './motion3d-composition'
import type { GeminiProducerVoice } from './gemini-producer-voice'
import {
  computeNarrationCacheKey,
  GeminiDailyQuotaTracker,
  loadProducerTtsConfig,
  readNarrationCache,
  resolveDesiredTtsChain,
  writeNarrationCache,
  type NarrationProviderId,
  type ProducerTtsConfig
} from './producer-narration-cache'
import {
  buildNarrationProviders,
  isFallbackableTtsError,
  shouldUseGeminiForScene,
  type NarrationProvider
} from './producer-narration-chain'
import type { ProducerScript, ProducerShot } from './video-producer-planning'

export type GeneratedShot = ProducerShot &
  Motion3dShot & {
    narrationProvider?: NarrationProviderId
    narrationCached?: boolean
  }

export type ResolvedProducerVoiceChain = {
  provider: NarrationProviderId
  providers: NarrationProvider[]
  config: ProducerTtsConfig
  cacheDir?: string
  quotaTracker: GeminiDailyQuotaTracker
}

export type NarrationShotLogEntry = {
  sceneIndex: number
  provider: NarrationProviderId
  cached: boolean
  fallbackFrom?: { provider: NarrationProviderId; reason: string }[]
}

export async function resolveProducerVoice(
  deps: VideoEngineProcessDeps,
  narration?: VideoStudioGeneration['narration'],
  options?: {
    projectDir?: string
    cacheDir?: string
    providersOverride?: Partial<Record<NarrationProviderId, NarrationProvider>>
    configOverride?: ProducerTtsConfig
    quotaTracker?: GeminiDailyQuotaTracker
  }
): Promise<ResolvedProducerVoiceChain> {
  const config = options?.configOverride ?? (await loadProducerTtsConfig(options?.projectDir))
  const cacheDir =
    options?.cacheDir ??
    process.env.ORCA_VIDEO_STUDIO_TTS_CACHE_DIR?.trim() ??
    (options?.projectDir ? join(options.projectDir, '.orca', 'tts-cache') : undefined)
  const quotaTracker =
    options?.quotaTracker ??
    new GeminiDailyQuotaTracker(
      cacheDir ? join(cacheDir, 'gemini-quota.json') : undefined,
      config.gemini.dailyQuotaLimit
    )
  const geminiVoice: GeminiProducerVoice | undefined =
    narration?.provider === 'gemini' ? (narration.voice ?? 'Charon') : undefined
  const allProviders = {
    ...buildNarrationProviders({ deps, config, quotaTracker, geminiVoice }),
    ...options?.providersOverride
  }
  const desiredChain = resolveDesiredTtsChain(config, narration)
  const available: NarrationProvider[] = []
  let firstError: string | undefined

  for (const id of desiredChain) {
    const provider = allProviders[id]
    if (!provider) {
      continue
    }
    const probe = await provider.probe()
    if (probe.available) {
      available.push(provider)
    } else if (!firstError && probe.reason) {
      firstError = probe.reason
    }
  }

  if (available.length === 0) {
    throw new Error(firstError ?? 'video_studio_auto_3d_voice_missing')
  }

  return {
    provider: available[0]!.id,
    providers: available,
    config,
    cacheDir,
    quotaTracker
  }
}

export async function generateProducerNarration(params: {
  directory: string
  plan: ProducerScript
  fps: number
  voice: ResolvedProducerVoiceChain
  ffmpeg: string
  deps: VideoEngineProcessDeps
  signal: AbortSignal
  onLog?: (line: string) => void
  onShotSynthesized?: (entry: NarrationShotLogEntry) => void
}): Promise<GeneratedShot[]> {
  const { directory, plan, fps, voice, ffmpeg, signal, onLog, onShotSynthesized } = params
  const shots: GeneratedShot[] = []

  for (const [index, shot] of plan.shots.entries()) {
    signal.throwIfAborted()
    const eligibleProviders = voice.providers.filter((provider) => {
      if (!provider.supportsLanguage(plan.language)) {
        return false
      }
      if (
        provider.id === 'gemini' &&
        !shouldUseGeminiForScene(voice.config.gemini.selectiveMode, index, plan.shots.length)
      ) {
        return false
      }
      return true
    })
    const candidates = eligibleProviders.length > 0 ? eligibleProviders : voice.providers
    const fallbacks: { provider: NarrationProviderId; reason: string }[] = []
    let synthesized: Awaited<ReturnType<NarrationProvider['synthesize']>> | undefined
    let lastError: unknown

    for (const provider of candidates) {
      signal.throwIfAborted()
      const cacheKey = computeNarrationCacheKey({
        text: shot.narration,
        language: plan.language,
        provider: provider.id,
        providerParams: provider.cacheParams(plan.language)
      })
      const cached = await readNarrationCache(voice.cacheDir, cacheKey, directory, index)
      if (cached) {
        synthesized = cached
        break
      }
      try {
        const fresh = await provider.synthesize(shot.narration, {
          language: plan.language,
          directory,
          sceneIndex: index,
          totalScenes: plan.shots.length,
          ffmpeg,
          signal
        })
        await writeNarrationCache(
          voice.cacheDir,
          cacheKey,
          join(directory, fresh.audioRelativePath),
          {
            provider: fresh.provider,
            audioExtension: fresh.audioExtension,
            audioSeconds: fresh.audioSeconds,
            cues: fresh.cues
          }
        )
        synthesized = fresh
        break
      } catch (error) {
        signal.throwIfAborted()
        lastError = error
        const reason = error instanceof Error ? error.message : String(error)
        const causeDetail =
          error instanceof Error && error.cause instanceof Error && error.cause.message
            ? `: ${error.cause.message}`
            : ''
        fallbacks.push({ provider: provider.id, reason })
        onLog?.(`[narration] scene-${index + 1}: ${provider.id} failed (${reason}${causeDetail})`)
        if (!isFallbackableTtsError(error)) {
          throw error
        }
      }
    }

    if (!synthesized) {
      if (lastError instanceof Error && lastError.message.startsWith('video_studio_')) {
        throw lastError
      }
      throw new Error('video_studio_auto_3d_voice_failed', { cause: lastError })
    }

    const logEntry: NarrationShotLogEntry = {
      sceneIndex: index,
      provider: synthesized.provider,
      cached: synthesized.cached,
      ...(fallbacks.length ? { fallbackFrom: fallbacks } : {})
    }
    onShotSynthesized?.(logEntry)
    onLog?.(
      `[narration] scene-${index + 1}: provider=${synthesized.provider}${synthesized.cached ? ' (cached)' : ''}${fallbacks.length ? ` fallbackFrom=${fallbacks.map((f) => `${f.provider}:${f.reason}`).join(',')}` : ''}`
    )

    shots.push({
      ...shot,
      audioSeconds: synthesized.audioSeconds,
      audioExtension: synthesized.audioExtension,
      captions: synthesized.cues,
      durationSeconds: Math.ceil((synthesized.audioSeconds + 0.3) * fps) / fps,
      narrationProvider: synthesized.provider,
      narrationCached: synthesized.cached
    })
  }

  return shots
}
