import {
  DEFAULT_CHAT_API_KEY_ENV,
  readRepairApiKey,
  RepairModelSchema,
  type RepairModel
} from '../repair/video-studio-repair-provider'

export const DEFAULT_KRYPTONLAB_CHAT_ENDPOINT = 'https://api.kryptonlab.id/v1/chat/completions'
export const DEFAULT_ZROUTER_CHAT_ENDPOINT = 'https://api.zrouter.dev/v1/chat/completions'
const DEFAULT_GEMINI_OPENAI_ENDPOINT =
  'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions'
const DEFAULT_GEMINI_FALLBACK_MODEL = 'gemini-2.5-flash'
const DEFAULT_PRIMARY_MODEL = 'gpt-6-luna'
const DEFAULT_SECONDARY_MODEL = 'deepseek-v4.1-flash'
const ENV_VAR_NAME_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/

export function normalizeChatCompletionsEndpoint(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '')
  if (!trimmed) {
    return trimmed
  }
  if (/\/chat\/completions$/i.test(trimmed)) {
    return trimmed
  }
  if (/\/v1(?:beta\/openai)?$/i.test(trimmed)) {
    return `${trimmed}/chat/completions`
  }
  return trimmed
}

export function resolveDefaultChatProvider(): { endpoint: string; apiKeyEnv: string } {
  const explicitEndpoint = process.env.ORCA_VIDEO_STUDIO_CHAT_ENDPOINT?.trim()
  const explicitKeyEnv = process.env.ORCA_VIDEO_STUDIO_CHAT_KEY_ENV?.trim()
  if (explicitEndpoint || explicitKeyEnv) {
    const endpoint = normalizeChatCompletionsEndpoint(
      explicitEndpoint ||
        (explicitKeyEnv === 'KRYPTONLAB_API_KEY'
          ? DEFAULT_KRYPTONLAB_CHAT_ENDPOINT
          : DEFAULT_ZROUTER_CHAT_ENDPOINT)
    )
    if (explicitKeyEnv) {
      return {
        endpoint,
        apiKeyEnv: ENV_VAR_NAME_PATTERN.test(explicitKeyEnv)
          ? explicitKeyEnv
          : DEFAULT_CHAT_API_KEY_ENV
      }
    }
    if (readRepairApiKey(DEFAULT_CHAT_API_KEY_ENV)) {
      return { endpoint, apiKeyEnv: DEFAULT_CHAT_API_KEY_ENV }
    }
    const inferredKeyEnv = endpoint.includes('kryptonlab.id')
      ? 'KRYPTONLAB_API_KEY'
      : 'ZROUTER_API_KEY'
    return { endpoint, apiKeyEnv: inferredKeyEnv }
  }
  if (process.env.ORCA_VIDEO_STUDIO_CHAT_API_KEY?.trim()) {
    return { endpoint: DEFAULT_KRYPTONLAB_CHAT_ENDPOINT, apiKeyEnv: DEFAULT_CHAT_API_KEY_ENV }
  }
  if (process.env.KRYPTONLAB_API_KEY?.trim()) {
    return { endpoint: DEFAULT_KRYPTONLAB_CHAT_ENDPOINT, apiKeyEnv: 'KRYPTONLAB_API_KEY' }
  }
  if (process.env.ZROUTER_API_KEY?.trim()) {
    return { endpoint: DEFAULT_ZROUTER_CHAT_ENDPOINT, apiKeyEnv: 'ZROUTER_API_KEY' }
  }
  return { endpoint: DEFAULT_KRYPTONLAB_CHAT_ENDPOINT, apiKeyEnv: 'KRYPTONLAB_API_KEY' }
}

export function motion3dModelIdsFromHost(): string[] {
  const configured = [
    process.env.ORCA_VIDEO_STUDIO_CHAT_MODEL ?? DEFAULT_PRIMARY_MODEL,
    ...(process.env.ORCA_VIDEO_STUDIO_CHAT_MODELS ?? '').split(',')
  ]
  return [
    ...new Set(configured.map((id) => id.trim()).filter((id) => id && id.length <= 256))
  ].slice(0, 24)
}

export function motion3dModelFromHost(modelId?: string): RepairModel {
  const { endpoint, apiKeyEnv } = resolveDefaultChatProvider()
  const availableModels = motion3dModelIdsFromHost()
  if (modelId && !availableModels.includes(modelId)) {
    throw new Error('video_studio_auto_3d_model_unavailable')
  }
  const result = RepairModelSchema.safeParse({
    id: modelId ?? availableModels[0],
    endpoint,
    apiKeyEnv,
    inputUsdPerMillion: 0,
    outputUsdPerMillion: 0
  })
  if (!result.success || !readRepairApiKey(apiKeyEnv)) {
    throw new Error('video_studio_auto_3d_model_missing')
  }
  return result.data
}

export function motion3dFallbackModelsFromHost(primary: RepairModel): RepairModel[] {
  const models: RepairModel[] = []
  const seen = new Set<string>([`${primary.endpoint}::${primary.id}`])
  const pushModel = (candidate: RepairModel) => {
    const key = `${candidate.endpoint}::${candidate.id}`
    if (seen.has(key)) {
      return
    }
    const parsed = RepairModelSchema.safeParse(candidate)
    if (parsed.success) {
      seen.add(key)
      models.push(parsed.data)
    }
  }

  // Independent cross-provider fallback first so a 503/120s gateway cutoff switches providers.
  if (primary.apiKeyEnv !== 'GEMINI_API_KEY' && process.env.GEMINI_API_KEY?.trim()) {
    pushModel({
      id: process.env.ORCA_VIDEO_STUDIO_GEMINI_CHAT_MODEL?.trim() || DEFAULT_GEMINI_FALLBACK_MODEL,
      endpoint: DEFAULT_GEMINI_OPENAI_ENDPOINT,
      apiKeyEnv: 'GEMINI_API_KEY',
      inputUsdPerMillion: 0,
      outputUsdPerMillion: 0,
      tokenLimitParameter: 'max_completion_tokens'
    })
  }

  const configured = (process.env.ORCA_VIDEO_STUDIO_CHAT_FALLBACK_MODELS ?? '')
    .split(',')
    .map((id) => id.trim())
    .filter((id) => id && id !== primary.id && id.length <= 256)
  const extraConfigured = motion3dModelIdsFromHost().filter((id) => id !== primary.id)
  const gatewaySecondary =
    primary.endpoint.includes('api.zrouter.dev') && primary.id !== DEFAULT_SECONDARY_MODEL
      ? [DEFAULT_SECONDARY_MODEL]
      : []
  for (const id of [...configured, ...extraConfigured, ...gatewaySecondary]) {
    pushModel({ ...primary, id })
  }

  if (
    primary.apiKeyEnv !== 'ZROUTER_API_KEY' &&
    !primary.endpoint.includes('api.zrouter.dev') &&
    process.env.ZROUTER_API_KEY?.trim()
  ) {
    pushModel({
      ...primary,
      // Custom router combo names (e.g. Gratisan) do not exist on api.zrouter.dev.
      id: primary.endpoint.includes('kryptonlab.id') ? primary.id : DEFAULT_PRIMARY_MODEL,
      endpoint: DEFAULT_ZROUTER_CHAT_ENDPOINT,
      apiKeyEnv: 'ZROUTER_API_KEY'
    })
  }
  return models
}
