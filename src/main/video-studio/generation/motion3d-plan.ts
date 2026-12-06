import { RepairModelSchema, type RepairModel } from '../repair/video-studio-repair-provider'

export function motion3dModelIdsFromHost(): string[] {
  const configured = [
    process.env.ORCA_VIDEO_STUDIO_CHAT_MODEL ?? 'gpt-6-luna',
    ...(process.env.ORCA_VIDEO_STUDIO_CHAT_MODELS ?? '').split(',')
  ]
  return [
    ...new Set(configured.map((id) => id.trim()).filter((id) => id && id.length <= 256))
  ].slice(0, 24)
}

export function motion3dModelFromHost(modelId?: string): RepairModel {
  const endpoint =
    process.env.ORCA_VIDEO_STUDIO_CHAT_ENDPOINT ?? 'https://api.zrouter.dev/v1/chat/completions'
  const apiKeyEnv = process.env.ORCA_VIDEO_STUDIO_CHAT_KEY_ENV ?? 'ZROUTER_API_KEY'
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
  if (!result.success || !process.env[apiKeyEnv]?.trim()) {
    throw new Error('video_studio_auto_3d_model_missing')
  }
  return result.data
}

const DEFAULT_ZROUTER_FALLBACK_MODEL = 'deepseek-v4.1-flash'
const DEFAULT_GEMINI_OPENAI_ENDPOINT =
  'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions'
const DEFAULT_GEMINI_FALLBACK_MODEL = 'gemini-2.5-flash'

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

  // Independent cross-provider fallback first so a ZRouter 503/120s gateway cutoff switches providers.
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
  const zrouterDefault =
    primary.endpoint.includes('api.zrouter.dev') && primary.id !== DEFAULT_ZROUTER_FALLBACK_MODEL
      ? [DEFAULT_ZROUTER_FALLBACK_MODEL]
      : []
  for (const id of [...configured, ...extraConfigured, ...zrouterDefault]) {
    pushModel({ ...primary, id })
  }
  return models
}
