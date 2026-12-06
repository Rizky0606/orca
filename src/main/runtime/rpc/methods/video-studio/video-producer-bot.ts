import type { Bot } from '../../../../../shared/bot-types'
import { VIDEO_PRODUCER_TEMPLATE_ID } from '../../../../../shared/bots/bot-templates'
import { OWNER_ACTS_FOR } from '../../../../../shared/bots/bot-acts-for'
import { agentSessionSendBodyFingerprint } from '../../../../../shared/agent-session/requests/structured-agent-session-send-mutation'
import {
  chatThatTookIt,
  runtimeBotAutomationSessions
} from '../../../../bots/bot-automation-sessions'
import {
  botMessageBody,
  closeBotSession,
  requireStructuredHost
} from '../../../../bots/bot-chat-session'
import { watchBotTurnEnds, type BotRunSend } from '../../../../bots/bot-run-turn-watch'
import { newBotVideoProducerSessionId } from '../../../../bots/bot-video-producer-session-id'
import type { VIDEO_PRODUCTION_ROLES } from '../../../../bots/bot-template-skills/video-production'
import { formatVideoProducerRolePrompt } from '../../../../video-studio/generation/video-producer-planning'
import type { StructuredAgentSessionHost } from '../../../../native-chat/agent-session-wire/host/structured-agent-session-host'
import type { OrcaRuntimeService } from '../../../orca-runtime'
import { mintAgentSessionOperationId } from '../../../orchestration/mailbox/structured-pointer/structured-pointer-operation-id'
import { sendAgentTurn } from '../../../orchestration/turn-delivery/send-agent-turn'

export type VideoProducerRole = keyof typeof VIDEO_PRODUCTION_ROLES

export type VideoProducerSession = {
  request(role: VideoProducerRole, prompt: string, signal: AbortSignal): Promise<string>
  close(): Promise<void>
}

const STAGE_TIMEOUT_MS = 180_000
const activeJobs = new WeakMap<OrcaRuntimeService, Set<string>>()

function compatible(bot: Bot): boolean {
  // These structured providers enforce Orca's reply-only mode, including disabling tools/hooks.
  return (
    bot.templateId === VIDEO_PRODUCER_TEMPLATE_ID &&
    (bot.agent === 'claude' || bot.agent === 'codex')
  )
}

export function listVideoProducerBots(runtime: OrcaRuntimeService): { id: string; name: string }[] {
  return runtime.bots?.enabled()
    ? runtime.bots
        .list()
        .filter(compatible)
        .map(({ id, name }) => ({ id, name }))
    : []
}

/** For the owner-gated Video Studio job only. No caller-supplied chat ID or attachment path. */
export function createVideoProducerSession(
  runtime: OrcaRuntimeService,
  botId: string,
  projectId: string,
  jobId: string
): VideoProducerSession {
  const key = JSON.stringify([projectId, jobId])
  const lifetime = new AbortController()
  let jobs: Set<string> | undefined
  let chat: { id: string; agent: Bot['agent']; host: StructuredAgentSessionHost } | undefined
  let opening: Promise<BotRunSend> | undefined
  let closing: Promise<void> | undefined
  let requesting = false

  function close(): Promise<void> {
    if (closing) {
      return closing
    }
    lifetime.abort(new Error('The Video Producer job conversation is closed.'))
    closing = (async () => {
      // Opening has abort admission gates. Wait until it cannot leave a new chat after close.
      await opening?.catch(() => undefined)
      if (chat?.host.deps.store.getConversation(chat.id)) {
        const closed = await closeBotSession(runtime, chat.id)
        if (!closed.stopped) {
          throw new Error(
            `Could not close the Video Producer job chat: ${closed.reason ?? 'unknown reason'}`
          )
        }
      }
      jobs?.delete(key)
    })()
    return closing
  }

  async function request(
    role: VideoProducerRole,
    prompt: string,
    signal: AbortSignal
  ): Promise<string> {
    signal.throwIfAborted()
    lifetime.signal.throwIfAborted()
    if (requesting) {
      throw new Error('The Video Producer job already has an active request.')
    }
    const bot =
      runtime.bots.enabled() &&
      runtime.bots.list().find((entry) => entry.id === botId && compatible(entry))
    if (!bot || (chat && chat.agent !== bot.agent)) {
      throw new Error(
        'Select an existing Orca Video Producer bot using Claude or Codex, then start a new job.'
      )
    }
    if (!jobs) {
      const current = activeJobs.get(runtime) ?? new Set<string>()
      if (current.has(key)) {
        throw new Error('This Video Producer job already has a conversation.')
      }
      current.add(key)
      activeJobs.set(runtime, current)
      jobs = current
    }
    requesting = true
    const deadline = new AbortController()
    const timeout = setTimeout(() => {
      deadline.abort(new Error(`The Video Producer ${role} stage timed out.`))
    }, STAGE_TIMEOUT_MS)
    const stop = AbortSignal.any([signal, lifetime.signal, deadline.signal])
    let dispose: (() => void) | undefined
    const { promise: interrupted, reject } = Promise.withResolvers<never>()
    const onAbort = (): void => reject(stop.reason)
    stop.addEventListener('abort', onAbort, { once: true })
    try {
      return await Promise.race([
        interrupted,
        (async () => {
          const host = chat?.host ?? (await requireStructuredHost(runtime))
          stop.throwIfAborted()
          const watch = watchBotTurnEnds(host)
          dispose = watch.dispose
          const text = formatVideoProducerRolePrompt(role, prompt)
          let delivered: BotRunSend
          if (chat) {
            const { id } = chat
            const body = botMessageBody(text)
            const outcome = await sendAgentTurn({
              kind: 'structured-session',
              host,
              sessionId: id,
              callerKey: `video-producer:${id}`,
              turn: {
                body,
                operationId: mintAgentSessionOperationId(Date.now()),
                expectedRuntimeFence: host.deps.store.requireWritableRecord(id).lease.runtimeFence,
                delivery: 'queue',
                beforeRun: () => stop.throwIfAborted()
              }
            })
            delivered = chatThatTookIt({
              sessionId: id,
              outcome,
              fingerprint: agentSessionSendBodyFingerprint(id, body)
            })
          } else {
            chat = { id: newBotVideoProducerSessionId(), agent: bot.agent, host }
            opening = runtimeBotAutomationSessions(runtime).startConversation(bot, {
              sessionId: chat.id,
              title: `Video Producer · ${projectId} · ${jobId}`,
              text,
              actsFor: { actsFor: [...OWNER_ACTS_FOR] },
              beforeFirstMessage: () => stop.throwIfAborted(),
              beforeDelivery: () => !stop.aborted
            })
            delivered = await opening
            opening = undefined
          }
          stop.throwIfAborted()
          const ending = await watch.next(delivered)
          if ('unavailable' in ending || ending.outcome !== 'success' || !ending.message.trim()) {
            throw new Error(
              `The Video Producer ${role} stage did not return its own completed response.`
            )
          }
          return ending.message
        })()
      ])
    } catch (error) {
      // Do not reuse an interrupted or failed chat for another stage.
      void close().catch((cause: unknown) =>
        console.warn('[video-producer] closing job chat failed', cause)
      )
      throw error
    } finally {
      requesting = false
      clearTimeout(timeout)
      stop.removeEventListener('abort', onAbort)
      dispose?.()
    }
  }

  return { request, close }
}
