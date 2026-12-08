import { appendFile, mkdir, readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import * as z from 'zod'
import { VIDEO_PRODUCTION_ROLES } from '../../bots/bot-template-skills/video-production'
import {
  readRepairApiKey,
  RepairModelSchema,
  RepairProviderHttpError,
  requestRepairProposal,
  type RepairModel,
  type RepairProposalOptions,
  type RepairUsage
} from '../repair/video-studio-repair-provider'
import {
  formatVideoProducerRolePrompt,
  type VideoProducerRequest,
  type VideoProducerRole
} from './video-producer-planning'

const EnvNameSchema = z
  .string()
  .trim()
  .min(1)
  .max(128)
  .regex(/^[A-Za-z_][A-Za-z0-9_]*$/)

export const Motion3dRoleModelEntrySchema = z.strictObject({
  model: z.string().trim().min(1).max(256),
  endpoint: z.string().trim().max(2048).optional(),
  endpointEnv: EnvNameSchema.optional(),
  apiKeyEnv: EnvNameSchema.optional(),
  maxTokens: z.number().int().min(256).max(128_000).optional(),
  temperature: z.number().min(0).max(2).optional(),
  tokenLimitParameter: z.enum(['max_completion_tokens', 'max_tokens']).optional()
})

const RoleKeys = Object.keys(VIDEO_PRODUCTION_ROLES) as [VideoProducerRole, ...VideoProducerRole[]]

export const Motion3dModelsConfigSchema = z.strictObject({
  schemaVersion: z.literal(1).default(1),
  default: Motion3dRoleModelEntrySchema.optional(),
  roles: z.partialRecord(z.enum(RoleKeys), Motion3dRoleModelEntrySchema).optional(),
  maxParallelAnimator: z.number().int().min(1).max(8).default(2)
})

export type Motion3dRoleModelEntry = z.infer<typeof Motion3dRoleModelEntrySchema>
export type Motion3dModelsConfig = z.infer<typeof Motion3dModelsConfigSchema>

export type LlmCallMetric = {
  timestamp: string
  role: VideoProducerRole
  model: string
  inputTokens: number
  outputTokens: number
  durationMs: number
  outcome: 'ok' | 'retry' | 'failed'
  attempt: number
  error?: string
}

export type ResolvedRoleModel = {
  model: RepairModel
  maxTokens: number
  temperature?: number
}

const DEFAULT_MAX_TOKENS = 16_384
const DEFAULT_HTTP_RETRIES = 3
const BASE_BACKOFF_MS = 1_000
const MAX_BACKOFF_MS = 30_000

export async function loadMotion3dModelsConfig(
  projectDir?: string
): Promise<Motion3dModelsConfig | undefined> {
  const envPath = process.env.ORCA_VIDEO_STUDIO_MODELS_CONFIG?.trim()
  const candidates = [envPath, projectDir ? join(projectDir, 'models.json') : undefined].filter(
    (entry): entry is string => Boolean(entry)
  )
  for (const candidate of candidates) {
    let raw: string
    try {
      raw = await readFile(candidate, 'utf8')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        if (candidate === envPath) {
          throw new Error('video_studio_auto_3d_model_missing', { cause: error })
        }
        continue
      }
      throw error
    }
    const parsed = Motion3dModelsConfigSchema.safeParse(JSON.parse(raw))
    if (!parsed.success) {
      throw new Error('video_studio_auto_3d_model_missing', { cause: parsed.error })
    }
    return parsed.data
  }
  return undefined
}

export function resolveMotion3dRoleModel(
  role: VideoProducerRole,
  fallback: RepairModel,
  config?: Motion3dModelsConfig
): ResolvedRoleModel {
  const entry = config?.roles?.[role] ?? config?.default
  if (!entry) {
    return { model: fallback, maxTokens: DEFAULT_MAX_TOKENS }
  }
  const endpointFromEnv = entry.endpointEnv ? process.env[entry.endpointEnv]?.trim() : undefined
  const endpoint = endpointFromEnv || entry.endpoint || fallback.endpoint
  const apiKeyEnv = entry.apiKeyEnv ?? fallback.apiKeyEnv
  const parsed = RepairModelSchema.safeParse({
    id: entry.model,
    endpoint,
    apiKeyEnv,
    inputUsdPerMillion: fallback.inputUsdPerMillion,
    outputUsdPerMillion: fallback.outputUsdPerMillion,
    tokenLimitParameter: entry.tokenLimitParameter ?? fallback.tokenLimitParameter
  })
  if (!parsed.success || (apiKeyEnv && !readRepairApiKey(apiKeyEnv))) {
    throw new Error('video_studio_auto_3d_model_missing')
  }
  return {
    model: parsed.data,
    maxTokens: entry.maxTokens ?? DEFAULT_MAX_TOKENS,
    temperature: entry.temperature
  }
}

export function resolveAnimatorConcurrency(config?: Motion3dModelsConfig): number {
  const envValue = process.env.ORCA_VIDEO_STUDIO_MAX_PARALLEL_ANIMATOR?.trim()
  if (envValue && /^\d+$/.test(envValue)) {
    return Math.min(8, Math.max(1, Number(envValue)))
  }
  return config?.maxParallelAnimator ?? 2
}

function isRetryableProviderError(error: unknown): { retryable: boolean; retryAfterMs?: number } {
  if (error instanceof RepairProviderHttpError) {
    const retryable = error.status === 429 || error.status >= 500
    return { retryable, retryAfterMs: error.retryAfterMs }
  }
  if (
    error instanceof Error &&
    (/timed out/i.test(error.message) || /request failed/i.test(error.message))
  ) {
    return { retryable: true }
  }
  return { retryable: false }
}

function waitWithAbort(ms: number, signal: AbortSignal): Promise<void> {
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

async function appendLlmMetric(metricsPath: string | undefined, metric: LlmCallMetric) {
  if (!metricsPath) {
    return
  }
  await mkdir(dirname(metricsPath), { recursive: true })
  await appendFile(metricsPath, `${JSON.stringify(metric)}\n`, 'utf8').catch(() => {})
}

export type CreateMotion3dModelRequestOptions = {
  defaultModel: RepairModel
  fallbackModels?: readonly RepairModel[]
  modelsConfig?: Motion3dModelsConfig
  metricsPath?: string
  maxHttpRetries?: number
  onLog?: (line: string) => void
  requestImpl?: (
    model: RepairModel,
    prompt: string,
    outputTokens: number,
    signal: AbortSignal,
    options?: RepairProposalOptions
  ) => Promise<{ text: string; usage: RepairUsage }>
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>
}

export function createMotion3dModelRequest(
  options: CreateMotion3dModelRequestOptions
): VideoProducerRequest {
  const requestImpl = options.requestImpl ?? requestRepairProposal
  const sleep = options.sleep ?? waitWithAbort
  const maxRetries = options.maxHttpRetries ?? DEFAULT_HTTP_RETRIES

  return async (role, prompt, signal) => {
    const resolved = resolveMotion3dRoleModel(role, options.defaultModel, options.modelsConfig)
    const primaryKey = `${resolved.model.endpoint}::${resolved.model.id}`
    const fallbackModels =
      role === 'animator' || role === 'revision' ? [] : (options.fallbackModels ?? [])
    const candidates = [
      resolved.model,
      ...fallbackModels.filter(
        (candidate) => `${candidate.endpoint}::${candidate.id}` !== primaryKey
      )
    ]
    const wrappedPrompt = formatVideoProducerRolePrompt(role, prompt)
    let lastError: unknown

    for (let attempt = 1; attempt <= maxRetries + 1; attempt += 1) {
      signal.throwIfAborted()
      const activeModel = candidates[(attempt - 1) % candidates.length]!
      const startedAt = Date.now()
      options.onLog?.(`[llm] ${role} → ${activeModel.id} (attempt ${attempt}/${maxRetries + 1})…`)
      try {
        const response = await requestImpl(
          activeModel,
          wrappedPrompt,
          resolved.maxTokens,
          signal,
          resolved.temperature !== undefined ? { temperature: resolved.temperature } : undefined
        )
        const durationMs = Date.now() - startedAt
        options.onLog?.(
          `[llm] ${role} done in ${(durationMs / 1000).toFixed(1)}s (${response.usage.outputTokens} tokens)`
        )
        await appendLlmMetric(options.metricsPath, {
          timestamp: new Date().toISOString(),
          role,
          model: activeModel.id,
          inputTokens: response.usage.inputTokens,
          outputTokens: response.usage.outputTokens,
          durationMs,
          outcome: 'ok',
          attempt
        })
        return response.text
      } catch (error) {
        signal.throwIfAborted()
        lastError = error
        const { retryable, retryAfterMs } = isRetryableProviderError(error)
        const willRetry = retryable && attempt <= maxRetries
        const errMessage = error instanceof Error ? error.message : String(error)
        await appendLlmMetric(options.metricsPath, {
          timestamp: new Date().toISOString(),
          role,
          model: activeModel.id,
          inputTokens: 0,
          outputTokens: 0,
          durationMs: Date.now() - startedAt,
          outcome: willRetry ? 'retry' : 'failed',
          attempt,
          error: errMessage
        })
        if (!willRetry) {
          options.onLog?.(`[llm] ${role} failed: ${errMessage}`)
          throw error
        }
        const delayMs =
          retryAfterMs ?? Math.min(MAX_BACKOFF_MS, BASE_BACKOFF_MS * 2 ** (attempt - 1))
        const nextModel = candidates[attempt % candidates.length]!
        const switchNote =
          `${nextModel.endpoint}::${nextModel.id}` !== `${activeModel.endpoint}::${activeModel.id}`
            ? ` (fallback → ${nextModel.id})`
            : ''
        options.onLog?.(
          `[llm] ${role} ${errMessage} — retrying in ${(delayMs / 1000).toFixed(1)}s${switchNote}…`
        )
        await sleep(delayMs, signal)
      }
    }
    throw lastError
  }
}

export async function runWithConcurrencyLimit<T>(
  items: readonly T[],
  limit: number,
  worker: (item: T, index: number) => Promise<void>,
  signal: AbortSignal
): Promise<void> {
  const concurrency = Math.max(1, Math.min(limit, items.length))
  let cursor = 0
  const runners = Array.from({ length: concurrency }, async () => {
    while (cursor < items.length) {
      signal.throwIfAborted()
      const index = cursor
      cursor += 1
      await worker(items[index]!, index)
    }
  })
  await Promise.all(runners)
}
