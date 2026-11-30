import { useMemo, useRef, useState } from 'react'
import type { NativeChatStructuredPrepareTurn } from '@/components/native-chat/native-chat-view-types'
import { useTranslate } from '@/i18n/use-translate'
import {
  resolveGeneralChatTurnModeForTarget,
  searchGeneralChatWebForTarget,
  startGeneralChatDeepResearchForTarget
} from '@/runtime/general-chat/general-chat-client'
import {
  canClassifyGeneralChatTurn,
  formatWebSearchContextPrompt,
  type DeepResearchJob,
  type GeneralChatMode,
  type GeneralChatSource
} from '../../../../shared/general-chat/general-chat-contract'
import type { RuntimeClientTarget } from '../../../../shared/remote-runtime/host-catalog/runtime-client-target'

export function useGeneralChatToolTurn({
  agent,
  sessionId,
  target,
  pairingRevision,
  onStart,
  onJob,
  onSources
}: {
  agent?: string
  sessionId?: string
  target: RuntimeClientTarget
  pairingRevision?: number
  onStart: () => void
  onJob: (job: DeepResearchJob) => void
  onSources: (sources: GeneralChatSource[]) => void
}) {
  const t = useTranslate()
  const [mode, setMode] = useState<GeneralChatMode>('auto')
  const [preparingMode, setPreparingMode] = useState<Exclude<GeneralChatMode, 'normal'> | null>(
    null
  )
  const preparing = useRef(false)
  const prepareTurn = useMemo<NativeChatStructuredPrepareTurn | undefined>(() => {
    if (!sessionId) {
      return undefined
    }
    return async ({ text, hasAttachments }, isCurrent) => {
      const onAccepted =
        mode === 'auto'
          ? undefined
          : () => setMode((current) => (current === mode ? 'auto' : current))
      if (preparing.current) {
        throw new Error(
          t('generalChat.mode.toolBusy', 'Wait for the current tool request to finish.')
        )
      }
      if (
        mode === 'normal' ||
        (mode === 'auto' && (hasAttachments || !canClassifyGeneralChatTurn(text.trim())))
      ) {
        return { onAccepted }
      }
      if (mode === 'deep-research' && hasAttachments) {
        throw new Error(
          t(
            'generalChat.research.attachmentsUnsupported',
            'Remove attachments before starting Deep Research.'
          )
        )
      }
      preparing.current = true
      setPreparingMode(mode)
      onStart()
      const route =
        mode === 'auto'
          ? resolveGeneralChatTurnModeForTarget(target, { sessionId, text }, pairingRevision).catch(
              () => 'normal' as const
            )
          : Promise.resolve(mode)
      return route
        .then(async (turnMode) => {
          if (!isCurrent() || turnMode === 'normal') {
            return { onAccepted }
          }
          setPreparingMode(turnMode)
          if (turnMode === 'deep-research') {
            const { job } = await startGeneralChatDeepResearchForTarget(
              target,
              { sessionId, agent, topic: text },
              pairingRevision
            )
            if (isCurrent()) {
              onJob(job)
            }
            return { intercepted: true, onAccepted }
          }
          const result = await searchGeneralChatWebForTarget(
            target,
            { sessionId, query: text, maxResults: 5, fetchTopPages: 3 },
            pairingRevision
          )
          if (isCurrent()) {
            onSources(result.allSessionSources)
          }
          return { text: formatWebSearchContextPrompt(text, result.sources), onAccepted }
        })
        .finally(() => {
          preparing.current = false
          setPreparingMode(null)
        })
    }
  }, [agent, mode, onJob, onSources, onStart, pairingRevision, sessionId, t, target])

  return { mode, setMode, preparingMode, prepareTurn }
}
