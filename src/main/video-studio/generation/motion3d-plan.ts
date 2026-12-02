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
