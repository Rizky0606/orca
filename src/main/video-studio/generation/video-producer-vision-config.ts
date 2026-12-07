import { readRepairApiKey, RepairModelSchema } from '../repair/video-studio-repair-provider'
import { normalizeChatCompletionsEndpoint, resolveDefaultChatProvider } from './motion3d-plan'
import { creativeVisionIdentity } from './video-producer-vision-identity'

export function configuredProducerVisionModel() {
  const id = process.env.ORCA_VIDEO_STUDIO_VISION_MODEL?.trim()
  if (!id) {
    return undefined
  }
  const chatProvider = resolveDefaultChatProvider()
  const apiKeyEnv = process.env.ORCA_VIDEO_STUDIO_VISION_KEY_ENV?.trim() || chatProvider.apiKeyEnv
  const endpoint = normalizeChatCompletionsEndpoint(
    process.env.ORCA_VIDEO_STUDIO_VISION_ENDPOINT?.trim() || chatProvider.endpoint
  )
  const parsed = RepairModelSchema.safeParse({
    id,
    endpoint,
    apiKeyEnv,
    inputUsdPerMillion: 0,
    outputUsdPerMillion: 0
  })
  return parsed.success && Boolean(readRepairApiKey(apiKeyEnv)) ? parsed.data : undefined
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
