import { createHash } from 'node:crypto'
import { copyFile, mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import * as z from 'zod'
import type { NarrationCue } from './producer-narration-cues'
import {
  loadProducerTtsConfig,
  NarrationProviderIdSchema,
  parseTtsChainEnv,
  ProducerTtsConfigSchema,
  resolveDesiredTtsChain,
  type NarrationProviderId,
  type ProducerTtsConfig
} from './producer-tts-config'

export {
  loadProducerTtsConfig,
  NarrationProviderIdSchema,
  parseTtsChainEnv,
  ProducerTtsConfigSchema,
  resolveDesiredTtsChain,
  type NarrationProviderId,
  type ProducerTtsConfig
}

export type CachedNarrationResult = {
  provider: NarrationProviderId
  audioRelativePath: string
  audioExtension: 'wav' | 'mp3'
  audioSeconds: number
  cues: NarrationCue[]
  cached: boolean
}

const GeminiQuotaStateSchema = z.strictObject({
  pacificDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  count429: z.number().int().nonnegative(),
  exhausted: z.boolean()
})

type GeminiQuotaState = z.infer<typeof GeminiQuotaStateSchema>

export function formatPacificDate(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Los_Angeles',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(now)
}

export class GeminiDailyQuotaTracker {
  private memoryState: GeminiQuotaState | null = null

  constructor(
    private readonly filePath: string | undefined,
    private readonly dailyLimit: number = 1,
    private readonly now: () => Date = () => new Date()
  ) {}

  private async readState(): Promise<GeminiQuotaState> {
    const today = formatPacificDate(this.now())
    if (this.filePath) {
      const raw = await readFile(this.filePath, 'utf8').catch(() => null)
      if (raw) {
        try {
          const parsed = GeminiQuotaStateSchema.safeParse(JSON.parse(raw))
          if (parsed.success && parsed.data.pacificDate === today) {
            this.memoryState = parsed.data
            return parsed.data
          }
        } catch {
          // Ignore corrupt quota file and reset for current Pacific day.
        }
      }
    }
    if (this.memoryState && this.memoryState.pacificDate === today) {
      return this.memoryState
    }
    const fresh: GeminiQuotaState = { pacificDate: today, count429: 0, exhausted: false }
    this.memoryState = fresh
    return fresh
  }

  async isExhausted(): Promise<boolean> {
    return (await this.readState()).exhausted
  }

  async recordQuotaExceeded(): Promise<GeminiQuotaState> {
    const current = await this.readState()
    const count429 = current.count429 + 1
    const next: GeminiQuotaState = {
      pacificDate: current.pacificDate,
      count429,
      exhausted: count429 >= this.dailyLimit
    }
    this.memoryState = next
    if (this.filePath) {
      await mkdir(dirname(this.filePath), { recursive: true })
      await writeFile(this.filePath, `${JSON.stringify(next, null, 2)}\n`, 'utf8').catch(() => {})
    }
    return next
  }
}

const CachedNarrationWordSchema = z.strictObject({
  start: z.number().nonnegative(),
  end: z.number().positive(),
  text: z.string().min(1)
})

const CachedNarrationMetadataSchema = z.strictObject({
  schemaVersion: z.literal(1),
  provider: NarrationProviderIdSchema,
  audioExtension: z.enum(['wav', 'mp3']),
  audioSeconds: z.number().positive(),
  cues: z.array(
    z.strictObject({
      start: z.number().nonnegative(),
      end: z.number().positive(),
      text: z.string().min(1),
      words: z.array(CachedNarrationWordSchema).optional()
    })
  )
})

export function computeNarrationCacheKey(params: {
  text: string
  language: 'id' | 'en'
  provider: NarrationProviderId
  providerParams: Record<string, unknown>
}): string {
  return createHash('sha256')
    .update(
      JSON.stringify({
        text: params.text,
        language: params.language,
        provider: params.provider,
        params: params.providerParams
      })
    )
    .digest('hex')
}

export async function readNarrationCache(
  cacheDir: string | undefined,
  key: string,
  targetDir: string,
  sceneIndex: number
): Promise<CachedNarrationResult | null> {
  if (!cacheDir) {
    return null
  }
  const raw = await readFile(join(cacheDir, `${key}.json`), 'utf8').catch(() => null)
  if (!raw) {
    return null
  }
  let parsedJson: unknown
  try {
    parsedJson = JSON.parse(raw)
  } catch {
    return null
  }
  const parsed = CachedNarrationMetadataSchema.safeParse(parsedJson)
  if (!parsed.success) {
    return null
  }
  const cachedAudio = join(cacheDir, `${key}.${parsed.data.audioExtension}`)
  if (!(await stat(cachedAudio).catch(() => null))?.isFile()) {
    return null
  }
  const audioRelativePath = `assets/audio/scene-${sceneIndex + 1}.${parsed.data.audioExtension}`
  const targetAudio = join(targetDir, audioRelativePath)
  await mkdir(dirname(targetAudio), { recursive: true })
  await copyFile(cachedAudio, targetAudio)
  return {
    provider: parsed.data.provider,
    audioRelativePath,
    audioExtension: parsed.data.audioExtension,
    audioSeconds: parsed.data.audioSeconds,
    cues: parsed.data.cues,
    cached: true
  }
}

export async function writeNarrationCache(
  cacheDir: string | undefined,
  key: string,
  sourceAudioPath: string,
  result: Omit<CachedNarrationResult, 'audioRelativePath' | 'cached'>
): Promise<void> {
  if (!cacheDir) {
    return
  }
  await mkdir(cacheDir, { recursive: true })
  await copyFile(sourceAudioPath, join(cacheDir, `${key}.${result.audioExtension}`))
  await writeFile(
    join(cacheDir, `${key}.json`),
    `${JSON.stringify(
      {
        schemaVersion: 1,
        provider: result.provider,
        audioExtension: result.audioExtension,
        audioSeconds: result.audioSeconds,
        cues: result.cues
      },
      null,
      2
    )}\n`,
    'utf8'
  )
}
