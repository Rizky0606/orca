import { readRepairApiKey, RepairModelSchema } from '../repair/video-studio-repair-provider'
import { normalizeChatCompletionsEndpoint, resolveDefaultChatProvider } from './motion3d-plan'
import { creativeVisionIdentity } from './video-producer-vision-identity'

const DEFAULT_GEMINI_VISION_MODEL = 'gemini-2.5-flash'
const DEFAULT_GEMINI_VISION_ENDPOINT =
  'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions'
const DEFAULT_GEMINI_VISION_KEY_ENV = 'GEMINI_API_KEY'

export function configuredProducerVisionModel() {
  const id = process.env.ORCA_VIDEO_STUDIO_VISION_MODEL?.trim()
  if (!id) {
    if (!readRepairApiKey(DEFAULT_GEMINI_VISION_KEY_ENV)) {
      return undefined
    }
    const parsed = RepairModelSchema.safeParse({
      id: DEFAULT_GEMINI_VISION_MODEL,
      endpoint: DEFAULT_GEMINI_VISION_ENDPOINT,
      apiKeyEnv: DEFAULT_GEMINI_VISION_KEY_ENV,
      inputUsdPerMillion: 0,
      outputUsdPerMillion: 0,
      tokenLimitParameter: 'max_completion_tokens'
    })
    return parsed.success ? parsed.data : undefined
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
