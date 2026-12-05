import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import * as z from 'zod'
import {
  VIDEO_STUDIO_GEMINI_VOICES,
  type VideoStudioGeneration
} from '../../../shared/video-studio/video-studio-generation-contract'
import { VoiceProfileSchema } from '../../../shared/video-studio/video-studio-voice-profile'
import {
  DEFAULT_GEMINI_TTS_ENDPOINT,
  DEFAULT_GEMINI_TTS_MODEL,
  DEFAULT_GEMINI_TTS_STYLES
} from './gemini-producer-voice'

export const NarrationProviderIdSchema = z.enum(['gemini', 'edge', 'kokoro'])
export type NarrationProviderId = z.infer<typeof NarrationProviderIdSchema>

const GeminiVoiceSchema = z.enum(VIDEO_STUDIO_GEMINI_VOICES)

export const ProducerTtsConfigSchema = z.strictObject({
  schemaVersion: z.literal(1).default(1),
  chain: z.array(NarrationProviderIdSchema).min(1).max(3).optional(),
  gemini: z
    .strictObject({
      endpoint: z.string().url().max(2048).default(DEFAULT_GEMINI_TTS_ENDPOINT),
      model: z.string().trim().min(1).max(256).default(DEFAULT_GEMINI_TTS_MODEL),
      voices: z
        .strictObject({
          id: GeminiVoiceSchema.default('Charon'),
          en: GeminiVoiceSchema.default('Charon')
        })
        .default({ id: 'Charon', en: 'Charon' }),
      styles: z
        .strictObject({
          id: z.string().trim().min(1).max(1000).default(DEFAULT_GEMINI_TTS_STYLES.id),
          en: z.string().trim().min(1).max(1000).default(DEFAULT_GEMINI_TTS_STYLES.en)
        })
        .default({ id: DEFAULT_GEMINI_TTS_STYLES.id, en: DEFAULT_GEMINI_TTS_STYLES.en }),
      whisperModelPath: z.string().trim().min(1).max(2048).optional(),
      selectiveMode: z.enum(['all', 'hook-and-payoff']).default('all'),
      dailyQuotaLimit: z.number().int().min(1).max(10_000).default(1)
    })
    .default({
      endpoint: DEFAULT_GEMINI_TTS_ENDPOINT,
      model: DEFAULT_GEMINI_TTS_MODEL,
      voices: { id: 'Charon', en: 'Charon' },
      styles: { id: DEFAULT_GEMINI_TTS_STYLES.id, en: DEFAULT_GEMINI_TTS_STYLES.en },
      selectiveMode: 'all',
      dailyQuotaLimit: 1
    }),
  edge: z
    .strictObject({
      voices: z
        .strictObject({
          id: z.string().trim().min(1).max(128).default('id-ID-GadisNeural'),
          en: z.string().trim().min(1).max(128).default('en-US-AriaNeural')
        })
        .default({ id: 'id-ID-GadisNeural', en: 'en-US-AriaNeural' }),
      rate: z.string().trim().min(1).max(32).optional()
    })
    .default({ voices: { id: 'id-ID-GadisNeural', en: 'en-US-AriaNeural' } }),
  kokoro: z
    .strictObject({
      voices: z
        .strictObject({
          id: VoiceProfileSchema.shape.voice.optional(),
          en: VoiceProfileSchema.shape.voice.default('af_heart')
        })
        .default({ en: 'af_heart' }),
      speed: z.number().min(0.5).max(2).default(1),
      allowIndonesian: z.boolean().default(false)
    })
    .default({ voices: { en: 'af_heart' }, speed: 1, allowIndonesian: false })
})

export type ProducerTtsConfig = z.infer<typeof ProducerTtsConfigSchema>

export function parseTtsChainEnv(raw: string | undefined): NarrationProviderId[] | undefined {
  if (!raw?.trim()) {
    return undefined
  }
  const parsed = raw
    .split(',')
    .map((item) => item.trim().toLowerCase())
    .filter(
      (item): item is NarrationProviderId => NarrationProviderIdSchema.safeParse(item).success
    )
  const unique = [...new Set(parsed)]
  return unique.length > 0 ? unique : undefined
}

export async function loadProducerTtsConfig(projectDir?: string): Promise<ProducerTtsConfig> {
  const envPath = process.env.ORCA_VIDEO_STUDIO_TTS_CONFIG?.trim()
  const candidates = [envPath, projectDir ? join(projectDir, 'tts.config.json') : undefined].filter(
    (entry): entry is string => Boolean(entry)
  )
  let base: ProducerTtsConfig = ProducerTtsConfigSchema.parse({})
  for (const candidate of candidates) {
    const raw = await readFile(candidate, 'utf8').catch(() => null)
    if (!raw) {
      continue
    }
    const parsed = ProducerTtsConfigSchema.safeParse(JSON.parse(raw))
    if (parsed.success) {
      base = parsed.data
      break
    }
  }
  const envChain = parseTtsChainEnv(process.env.ORCA_VIDEO_STUDIO_TTS_CHAIN)
  const envSelective = process.env.ORCA_VIDEO_STUDIO_GEMINI_SELECTIVE?.trim()
  return {
    ...base,
    ...(envChain ? { chain: envChain } : {}),
    gemini: {
      ...base.gemini,
      ...(envSelective === 'hook-and-payoff' || envSelective === 'all'
        ? { selectiveMode: envSelective }
        : {})
    }
  }
}

export function resolveDesiredTtsChain(
  config: ProducerTtsConfig,
  narration?: VideoStudioGeneration['narration']
): NarrationProviderId[] {
  if (config.chain?.length && !narration) {
    return [...config.chain]
  }
  const primary = narration?.provider
  const configured = config.chain ?? ['gemini', 'edge', 'kokoro']
  if (!primary) {
    return [...configured]
  }
  const fallbackOrder: NarrationProviderId[] =
    primary === 'gemini'
      ? ['gemini', 'edge', 'kokoro']
      : primary === 'kokoro'
        ? ['kokoro', 'edge']
        : ['edge', 'kokoro']
  return [...new Set<NarrationProviderId>([primary, ...configured, ...fallbackOrder])].filter(
    (id) => (primary === 'edge' ? id !== 'gemini' : true)
  )
}
