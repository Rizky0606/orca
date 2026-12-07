import { z } from 'zod'
import { waitForPromiseWithSignal } from '../../../shared/concurrency/abort-signal-reason'
import {
  FetchResponseBodyTooLargeError,
  readFetchResponseJsonWithinLimit
} from '../../../shared/network/fetch-response-body'
import { getMainHttpClient } from '../../network/http-client'

const MAX_PROMPT_BYTES = 1024 * 1024
const MAX_VISION_REQUEST_BYTES = 1536 * 1024
const MAX_RESPONSE_BYTES = 1024 * 1024
const MAX_OUTPUT_TOKENS = 128_000
const CHAT_OVERHEAD_TOKENS = 128
const REQUEST_TIMEOUT_MS = 240_000

const RateSchema = z.number().nonnegative().max(1_000_000)
const TokenCountSchema = z.int().nonnegative().max(1_000_000_000)
const PricingSchema = z.object({
  inputUsdPerMillion: RateSchema,
  outputUsdPerMillion: RateSchema
})
const UsageSchema = z.object({
  inputTokens: TokenCountSchema,
  outputTokens: TokenCountSchema
})

function isRepairEndpoint(value: string): boolean {
  return (
    /^https?:\/\/[^/?#\\@\s]+(?:[/?#]|$)/i.test(value) &&
    URL.canParse(value) &&
    (/^https:\/\//i.test(value) ||
      /^http:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?(?:[/?#]|$)/i.test(value))
  )
}

const ENV_VAR_NAME_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/
export const DEFAULT_CHAT_API_KEY_ENV = 'ORCA_VIDEO_STUDIO_CHAT_API_KEY'

function isValidHeaderToken(value: string): boolean {
  return value.length > 0 && value.length <= 8192 && /^[!-~]+$/.test(value)
}

export function readRepairApiKey(apiKeyEnv?: string): string | undefined {
  if (!apiKeyEnv) {
    return undefined
  }
  const direct = process.env[apiKeyEnv]?.trim()
  if (direct && isValidHeaderToken(direct)) {
    return direct
  }
  if (apiKeyEnv === DEFAULT_CHAT_API_KEY_ENV) {
    // Support literal keys placed directly in ORCA_VIDEO_STUDIO_CHAT_KEY_ENV.
    const rawKeyEnv = process.env.ORCA_VIDEO_STUDIO_CHAT_KEY_ENV?.trim()
    if (rawKeyEnv && !ENV_VAR_NAME_PATTERN.test(rawKeyEnv) && isValidHeaderToken(rawKeyEnv)) {
      return rawKeyEnv
    }
  }
  return undefined
}

export const RepairModelSchema = z.strictObject({
  id: z.string().trim().min(1).max(256),
  label: z.string().trim().min(1).max(256).optional(),
  endpoint: z.string().max(2048).refine(isRepairEndpoint, 'Expected HTTPS or loopback HTTP'),
  apiKeyEnv: z.string().max(128).regex(ENV_VAR_NAME_PATTERN).optional(),
  ...PricingSchema.shape,
  tokenLimitParameter: z
    .enum(['max_completion_tokens', 'max_tokens'])
    .default('max_completion_tokens')
})

export type RepairModel = z.input<typeof RepairModelSchema>
export type RepairUsage = z.infer<typeof UsageSchema>

const ProviderResponseSchema = z.object({
  error: z.null().optional(),
  usage: z.object({
    prompt_tokens: TokenCountSchema,
    completion_tokens: TokenCountSchema
  }),
  choices: z.array(z.unknown())
})
const ProviderChoiceSchema = z.object({
  finish_reason: z.string().nullable().optional(),
  message: z.object({ content: z.string() })
})

function validateRequestLimits(prompt: string, outputTokens: number): number {
  const promptBytes = Buffer.byteLength(prompt, 'utf8')
  if (promptBytes > MAX_PROMPT_BYTES) {
    throw new Error('Repair prompt exceeds its size limit')
  }
  if (!Number.isInteger(outputTokens) || outputTokens < 1 || outputTokens > MAX_OUTPUT_TOKENS) {
    throw new Error('Invalid repair output token limit')
  }
  return promptBytes
}

export function costRepairUsageMicros(model: RepairModel, usage: RepairUsage): number {
  const rates = PricingSchema.safeParse(model)
  const counts = UsageSchema.safeParse(usage)
  if (!rates.success || !counts.success) {
    throw new Error('Invalid repair pricing or token usage')
  }
  // USD per million tokens is numerically equal to microdollars per token.
  return Math.ceil(
    counts.data.inputTokens * rates.data.inputUsdPerMillion +
      counts.data.outputTokens * rates.data.outputUsdPerMillion
  )
}

export function quoteRepairModelMicros(
  model: RepairModel,
  prompt: string,
  outputTokens: number
): number {
  const promptBytes = validateRequestLimits(prompt, outputTokens)
  return costRepairUsageMicros(model, {
    inputTokens: promptBytes + CHAT_OVERHEAD_TOKENS,
    outputTokens
  })
}

function requestFailure(deadline: AbortSignal, cancellation?: AbortSignal): Error {
  if (cancellation?.aborted) {
    return new Error('Repair provider request was cancelled')
  }
  if (deadline.aborted) {
    return new Error('Repair provider request timed out')
  }
  return new Error('Repair provider request failed')
}

export class RepairProviderHttpError extends Error {
  constructor(
    readonly status: number,
    readonly retryAfterMs?: number
  ) {
    super(`Repair provider returned HTTP ${status}`)
    this.name = 'RepairProviderHttpError'
  }
}

export type RepairProposalOptions = {
  temperature?: number
}

function parseRetryAfterMs(header: string | null): number | undefined {
  if (!header) {
    return undefined
  }
  const trimmed = header.trim()
  if (/^\d+$/.test(trimmed)) {
    return Math.min(120_000, Math.max(0, Number(trimmed) * 1000))
  }
  const timestamp = Date.parse(trimmed)
  if (Number.isFinite(timestamp)) {
    return Math.min(120_000, Math.max(0, timestamp - Date.now()))
  }
  return undefined
}

export async function requestRepairProposal(
  model: RepairModel,
  prompt: string,
  outputTokens: number,
  cancellation?: AbortSignal,
  options?: RepairProposalOptions
): Promise<{ text: string; usage: RepairUsage }> {
  validateRequestLimits(prompt, outputTokens)
  return requestModelCompletion(model, prompt, outputTokens, cancellation, options)
}

export type RepairVisionPart =
  | { type: 'text'; text: string }
  | { type: 'image_url'; image_url: { url: string } }

export async function requestRepairVisionReview(
  model: RepairModel,
  content: RepairVisionPart[],
  outputTokens: number,
  cancellation: AbortSignal
): Promise<string> {
  validateRequestLimits('', outputTokens)
  const { text } = await requestModelCompletion(model, content, outputTokens, cancellation)
  return text
}

async function requestModelCompletion(
  model: RepairModel,
  content: string | RepairVisionPart[],
  outputTokens: number,
  cancellation?: AbortSignal,
  options?: RepairProposalOptions
): Promise<{ text: string; usage: RepairUsage }> {
  const result = RepairModelSchema.safeParse(model)
  if (!result.success) {
    throw new Error('Invalid repair model configuration')
  }
  const config = result.data
  const vision = typeof content !== 'string'
  const payload: Record<string, unknown> = {
    model: config.id,
    messages: [{ role: 'user', content }],
    [config.tokenLimitParameter]: outputTokens,
    n: 1,
    stream: false
  }
  if (
    options?.temperature !== undefined &&
    Number.isFinite(options.temperature) &&
    options.temperature >= 0 &&
    options.temperature <= 2
  ) {
    payload.temperature = options.temperature
  }
  const body = JSON.stringify(payload)
  if (vision && Buffer.byteLength(body, 'utf8') > MAX_VISION_REQUEST_BYTES) {
    throw new Error('Vision provider request exceeds its size limit')
  }

  const headers = new Headers({ accept: 'application/json', 'content-type': 'application/json' })
  if (config.apiKeyEnv) {
    const key = readRepairApiKey(config.apiKeyEnv)
    if (!key) {
      throw new Error('Repair provider API key is missing or invalid')
    }
    headers.set('authorization', `Bearer ${key}`)
  }

  const deadline = AbortSignal.timeout(REQUEST_TIMEOUT_MS)
  const signal = cancellation ? AbortSignal.any([deadline, cancellation]) : deadline
  let response: Response
  try {
    signal.throwIfAborted()
    response = await waitForPromiseWithSignal(
      getMainHttpClient().fetch(config.endpoint, {
        method: 'POST',
        headers,
        credentials: 'omit',
        redirect: 'error',
        signal,
        body
      }),
      signal
    )
  } catch {
    throw requestFailure(deadline, cancellation)
  }
  if (!response.ok) {
    const retryAfterMs = parseRetryAfterMs(response.headers.get('retry-after'))
    void response.body?.cancel().catch(() => undefined)
    throw new RepairProviderHttpError(response.status, retryAfterMs)
  }

  let data: unknown
  try {
    data = await waitForPromiseWithSignal(
      readFetchResponseJsonWithinLimit<unknown>(response, MAX_RESPONSE_BYTES),
      signal
    )
  } catch (error) {
    if (error instanceof FetchResponseBodyTooLargeError) {
      throw new Error('Repair provider response exceeds its size limit')
    }
    if (error instanceof SyntaxError) {
      throw new Error('Repair provider returned invalid JSON')
    }
    throw requestFailure(deadline, cancellation)
  }
  const parsed = ProviderResponseSchema.safeParse(data)
  if (!parsed.success) {
    throw new Error('Repair provider response did not report valid token usage and choices')
  }
  const { usage: reported, choices } = parsed.data
  const choice = ProviderChoiceSchema.safeParse(choices[0])
  const complete = !vision || (choices.length === 1 && choice.data?.finish_reason === 'stop')
  return {
    text: complete ? (choice.data?.message.content ?? '') : '',
    usage: { inputTokens: reported.prompt_tokens, outputTokens: reported.completion_tokens }
  }
}
