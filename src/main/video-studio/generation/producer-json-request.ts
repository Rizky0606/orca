import * as z from 'zod'
import {
  videoProductionInstructions,
  type VIDEO_PRODUCTION_ROLES
} from '../../bots/bot-template-skills/video-production'
import { requestRepairProposal, type RepairModel } from '../repair/video-studio-repair-provider'

export type VideoProducerRole = keyof typeof VIDEO_PRODUCTION_ROLES
export type VideoProducerSession = {
  request: (role: VideoProducerRole, prompt: string, signal: AbortSignal) => Promise<string>
  close: () => Promise<void>
}
export type VideoProducerRequest = VideoProducerSession['request']

export function formatVideoProducerRolePrompt(role: VideoProducerRole, prompt: string): string {
  return `${videoProductionInstructions(role)}\n\n<stage-input>\n${prompt}\n</stage-input>`
}

export function videoProducerRequest(
  model: RepairModel,
  bot?: VideoProducerSession
): VideoProducerRequest {
  return (
    bot?.request ??
    (async (role, prompt, signal) =>
      (
        await requestRepairProposal(
          model,
          formatVideoProducerRolePrompt(role, prompt),
          16384,
          signal
        )
      ).text)
  )
}

export function stripJsonFence(text: string): string {
  const withoutThinking = text.replace(/^\s*(?:<think>[\s\S]*?<\/think>\s*)+/i, '').trim()
  if (withoutThinking.startsWith('{') || withoutThinking.startsWith('[')) {
    return withoutThinking
  }
  const fenced = withoutThinking.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i)
  if (fenced) {
    return fenced[1]!.trim()
  }
  const embeddedFence = withoutThinking.match(/```(?:json)?\s*([\s\S]*?)\s*```/i)
  return (embeddedFence ? embeddedFence[1]! : withoutThinking).trim()
}

function formatValidationFeedback(error: unknown): string {
  if (error instanceof z.ZodError) {
    return error.issues
      .slice(0, 8)
      .map((issue) => `${issue.path.join('.') || '<root>'}: ${issue.message}`)
      .join('; ')
  }
  return error instanceof Error ? error.message : String(error)
}

export function parseProducerJson<T>(schema: z.ZodType<T>, text: string): T {
  try {
    return schema.parse(JSON.parse(stripJsonFence(text)))
  } catch (cause) {
    throw new Error('video_studio_auto_3d_plan_invalid', { cause })
  }
}

export async function requestValidatedProducerJson<T>(params: {
  request: VideoProducerRequest
  role: VideoProducerRole
  prompt: string
  schema: z.ZodType<T>
  signal: AbortSignal
  maxRetries?: number
  errorCode?: string
}): Promise<T> {
  const {
    request,
    role,
    prompt,
    schema,
    signal,
    maxRetries = 2,
    errorCode = 'video_studio_auto_3d_plan_invalid'
  } = params
  let currentPrompt = prompt
  let lastCause: unknown
  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    signal.throwIfAborted()
    const raw = await request(role, currentPrompt, signal)
    try {
      const parsedJson: unknown = JSON.parse(stripJsonFence(raw))
      const validated = schema.safeParse(parsedJson)
      if (validated.success) {
        return validated.data
      }
      lastCause = validated.error
    } catch (error) {
      lastCause = error
    }
    if (attempt < maxRetries) {
      currentPrompt = [
        prompt,
        `Previous JSON reply failed validation (${formatValidationFeedback(lastCause)}). Fix every error and return ONLY valid JSON matching the schema.`
      ].join('\n\n')
    }
  }
  throw new Error(errorCode, { cause: lastCause })
}
