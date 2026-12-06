import { describeProducerVision } from '../../../../video-studio/generation/video-producer-vision-config'
import type {
  VideoStudioCompositionState,
  VideoStudioRenderOptions
} from '../../../../../shared/video-studio/video-studio-rpc-contract'
import { InvalidArgumentError, type RpcContext } from '../../core'
import { createVideoProducerSession, listVideoProducerBots } from './video-producer-bot'

export function producerCompositionState(
  state: VideoStudioCompositionState,
  context: RpcContext
): VideoStudioCompositionState {
  return canRunVideoProducer(context)
    ? {
        ...state,
        producerBots: listVideoProducerBots(context.runtime),
        creativeVision: describeProducerVision()
      }
    : state
}

export function producerBotForRender(
  context: RpcContext,
  projectId: string,
  options: VideoStudioRenderOptions
) {
  const { botId, modelId, visionConsent, references, narration } = options.generation ?? {}
  if (references && !canRunVideoProducer(context)) {
    throw new InvalidArgumentError('Only the local desktop owner can attach host video files.')
  }
  const pairedWindow =
    context.caller?.kind === 'paired-device' &&
    !context.caller.agent &&
    context.callerScope?.kind === 'runtime-paired' &&
    !context.plugin
  if (narration?.provider === 'gemini' && !canRunVideoProducer(context) && !pairedWindow) {
    throw new InvalidArgumentError('Gemini narration requires an Orca desktop window.')
  }
  if ((botId || visionConsent) && !canRunVideoProducer(context)) {
    throw new InvalidArgumentError(
      'Video Producer and vision approval require the host owner in Orca.'
    )
  }
  if (options.approveDraftRenderId && !canRunVideoProducer(context) && !pairedWindow) {
    throw new InvalidArgumentError('Draft approval requires an Orca desktop window.')
  }
  const resolvedBotId =
    botId ??
    (options.generate3d && !modelId && canRunVideoProducer(context)
      ? listVideoProducerBots(context.runtime)[0]?.id
      : undefined)
  return resolvedBotId
    ? (jobId: string) =>
        createVideoProducerSession(context.runtime, resolvedBotId, projectId, jobId)
    : undefined
}

function canRunVideoProducer(context: RpcContext): boolean {
  return (
    context.caller?.kind === 'desktop' &&
    !context.plugin &&
    (context.callerScope === undefined || context.callerScope.kind === 'owner')
  )
}
