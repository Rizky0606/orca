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

export function motion3dFallbackModelsFromHost(primary: RepairModel): RepairModel[] {
  const configured = (process.env.ORCA_VIDEO_STUDIO_CHAT_FALLBACK_MODELS ?? '')
    .split(',')
    .map((id) => id.trim())
    .filter((id) => id && id !== primary.id && id.length <= 256)
  const extraConfigured = motion3dModelIdsFromHost().filter((id) => id !== primary.id)
  const zrouterDefault =
    primary.endpoint.includes('api.zrouter.dev') && primary.id !== DEFAULT_ZROUTER_FALLBACK_MODEL
      ? [DEFAULT_ZROUTER_FALLBACK_MODEL]
      : []
  const ids = [...new Set([...configured, ...extraConfigured, ...zrouterDefault])]
  const models: RepairModel[] = []
  for (const id of ids) {
    const parsed = RepairModelSchema.safeParse({ ...primary, id })
    if (parsed.success) {
      models.push(parsed.data)
    }
  }
  return models
}
