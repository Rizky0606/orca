import { RepairModelSchema } from '../repair/video-studio-repair-provider'
import { creativeVisionIdentity } from './video-producer-vision-identity'

export function configuredProducerVisionModel() {
  const id = process.env.ORCA_VIDEO_STUDIO_VISION_MODEL?.trim()
  if (!id) {
    return undefined
  }
  const apiKeyEnv =
    process.env.ORCA_VIDEO_STUDIO_VISION_KEY_ENV ??
    process.env.ORCA_VIDEO_STUDIO_CHAT_KEY_ENV ??
    'ZROUTER_API_KEY'
  const parsed = RepairModelSchema.safeParse({
    id,
    endpoint:
      process.env.ORCA_VIDEO_STUDIO_VISION_ENDPOINT ??
      process.env.ORCA_VIDEO_STUDIO_CHAT_ENDPOINT ??
      'https://api.zrouter.dev/v1/chat/completions',
    apiKeyEnv,
    inputUsdPerMillion: 0,
    outputUsdPerMillion: 0
  })
  return parsed.success && process.env[apiKeyEnv]?.trim() ? parsed.data : undefined
}

export function describeProducerVision() {
  const model = configuredProducerVisionModel()
  if (!model) {
    return undefined
  }
  return {
    identity: creativeVisionIdentity(model),
    provider: new URL(model.endpoint).host,
    modelId: model.id
  }
}
