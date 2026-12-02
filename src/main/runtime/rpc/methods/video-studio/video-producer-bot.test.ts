import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { OrcaRuntimeService } from '../../../orca-runtime'
import { createVideoProducerSession, listVideoProducerBots } from './video-producer-bot'

const native = vi.hoisted(() => ({
  start: vi.fn(async (_bot: unknown, { sessionId }: { sessionId: string }) => ({
    sessionId,
    clientMessageId: 'start',
    fingerprint: 'start'
  })),
  send: vi.fn(async (_input: { sessionId: string; turn: { beforeRun(): void } }) => ({
    kind: 'sent',
    clientMessageId: 'send'
  })),
  next: vi.fn(async (_send: unknown) => ({ outcome: 'success', message: '{"ok":true}' })),
  dispose: vi.fn(),
  close: vi.fn(async (_runtime: unknown, _id: string) => ({ stopped: true }))
}))
vi.mock('../../../../bots/bot-automation-sessions', () => ({
  runtimeBotAutomationSessions: () => ({ startConversation: native.start }),
  chatThatTookIt: ({
    sessionId,
    outcome,
    fingerprint
  }: {
    sessionId: string
    outcome: { clientMessageId: string }
    fingerprint: string
  }) => ({ sessionId, clientMessageId: outcome.clientMessageId, fingerprint })
}))
vi.mock('../../../../bots/bot-run-turn-watch', () => ({ watchBotTurnEnds: () => native }))
vi.mock('../../../../bots/bot-chat-session', () => ({
  requireStructuredHost: async () => ({
    deps: {
      store: {
        getConversation: () => true,
        requireWritableRecord: () => ({ lease: { runtimeFence: 1 } })
      }
    }
  }),
  botMessageBody: (text: string) => ({
    kind: 'message',
    role: 'user',
    blocks: [{ type: 'text', text }]
  }),
  closeBotSession: native.close
}))
vi.mock('../../../orchestration/turn-delivery/send-agent-turn', () => ({
  sendAgentTurn: native.send
}))

const bot = { id: 'producer', name: 'Producer', templateId: 'video-producer', agent: 'claude' }
// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: Other runtime capabilities are mocked at their call sites.
const runtime = <OrcaRuntimeService>(<unknown>{
  bots: {
    enabled: () => true,
    list: () => [
      bot,
      { ...bot, id: 'other', templateId: undefined },
      { ...bot, id: 'acp', agent: 'acp' }
    ]
  }
})
const signal = new AbortController().signal

beforeEach(() => vi.clearAllMocks())

describe('Video Producer native sessions', () => {
  it('rejects a non-producer selection without opening a bot conversation', async () => {
    expect(listVideoProducerBots(runtime)).toEqual([{ id: bot.id, name: bot.name }])
    const job = createVideoProducerSession(runtime, 'other', 'project', 'job')
    await expect(job.request('research', 'brief', signal)).rejects.toThrow(/select/i)
    expect(native.start).not.toHaveBeenCalled()
  })

  it('reuses the job conversation for later roles and does not cross jobs', async () => {
    const first = createVideoProducerSession(runtime, bot.id, 'project', 'one')
    const second = createVideoProducerSession(runtime, bot.id, 'project', 'two')
    expect(native.start).not.toHaveBeenCalled()
    await expect(first.request('research', 'brief', signal)).resolves.toBe('{"ok":true}')
    await second.request('director', 'story', signal)
    await first.request('editor', 'cut', signal)
    const [firstId, secondId] = native.start.mock.calls.map(([, input]) => input.sessionId)
    expect(firstId).not.toBe(secondId)
    expect(native.send.mock.calls.map(([{ sessionId }]) => sessionId)).toEqual([firstId])
    await Promise.all([first.close(), second.close()])
  })

  it('withdraws a follow-up that reaches native admission after cancellation', async () => {
    const job = createVideoProducerSession(runtime, bot.id, 'project', 'late')
    await job.request('research', 'brief', signal)
    const cancel = new AbortController()
    const gate = Promise.withResolvers<void>()
    const admitted = Promise.withResolvers<boolean>()
    native.send.mockImplementationOnce(async ({ turn }) => {
      await gate.promise
      try {
        turn.beforeRun()
        admitted.resolve(true)
        return { kind: 'sent', clientMessageId: 'late' }
      } catch (error) {
        admitted.resolve(false)
        throw error
      }
    })
    const rejected = expect(job.request('director', 'story', cancel.signal)).rejects.toThrow(
      'cancelled'
    )
    await vi.waitFor(() => expect(native.send).toHaveBeenCalledOnce())
    cancel.abort(new Error('cancelled'))
    await rejected
    await job.close()
    gate.resolve()
    expect(await admitted.promise).toBe(false)
  })

  it('rejects overlapping requests and closes the job chat after cancellation', async () => {
    native.next.mockImplementationOnce(() => Promise.withResolvers<never>().promise)
    const job = createVideoProducerSession(runtime, bot.id, 'project', 'job')
    const cancel = new AbortController()
    const request = job.request('research', 'brief', cancel.signal)
    const rejected = expect(request).rejects.toThrow('cancelled')
    await vi.waitFor(() => expect(native.next).toHaveBeenCalledTimes(1))
    await expect(job.request('editor', 'cut', signal)).rejects.toThrow(/active/i)
    const duplicate = createVideoProducerSession(runtime, bot.id, 'project', 'job')
    await expect(duplicate.request('editor', 'cut', signal)).rejects.toThrow(/already/i)
    cancel.abort(new Error('cancelled'))
    await rejected
    await job.close()
    expect(native.close.mock.calls.map(([, id]) => id)).toEqual([
      native.start.mock.calls[0][1].sessionId
    ])
  })

  it('times out a silent native conversation and closes it', async () => {
    vi.useFakeTimers()
    try {
      native.next.mockImplementationOnce(() => Promise.withResolvers<never>().promise)
      const job = createVideoProducerSession(runtime, bot.id, 'project', 'timeout')
      const rejected = expect(job.request('animator', 'scene', signal)).rejects.toThrow(
        /timed out/i
      )
      await vi.advanceTimersByTimeAsync(180_000)
      await rejected
      await job.close()
      expect(native.close).toHaveBeenCalledOnce()
    } finally {
      vi.useRealTimers()
    }
  })
})
