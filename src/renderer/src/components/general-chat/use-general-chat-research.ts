import { useCallback, useState } from 'react'
import { sendStructuredAgentSessionMessage } from '@/components/native-chat/session/structured/delivery/structured-agent-session-message-sender'
import type { NativeChatStructuredPrepareTurn } from '@/components/native-chat/native-chat-view-types'
import { useVideoStudioSelection } from '@/components/video-studio/video-studio-selection'
import { useTranslate } from '@/i18n/use-translate'
import {
  cancelGeneralChatDeepResearchForTarget,
  clearGeneralChatSourcesForTarget,
  deleteGeneralChatSourceForTarget,
  handoffGeneralChatToVideoStudioForTarget,
  pauseGeneralChatDeepResearchForTarget,
  resumeGeneralChatDeepResearchForTarget,
  searchGeneralChatWebForTarget
} from '@/runtime/general-chat/general-chat-client'
import { useAppStore } from '@/store'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type {
  DeepResearchJob,
  GeneralChatMode,
  GeneralChatSource
} from '../../../../shared/general-chat/general-chat-contract'
import type { RuntimeClientTarget } from '../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import { useGeneralChatResearchData } from './use-general-chat-research-data'
import { useGeneralChatToolTurn } from './use-general-chat-tool-turn'

export type GeneralChatResearchController = {
  mode: GeneralChatMode
  setMode: (mode: GeneralChatMode) => void
  openPanel: 'sources' | 'research' | null
  togglePanel: (panel: 'sources' | 'research') => void
  sources: GeneralChatSource[]
  jobs: DeepResearchJob[]
  selectedJob: DeepResearchJob | null
  selectedCitations: GeneralChatSource[]
  searching: boolean
  preparing: boolean
  busyAction: string | null
  error: string | null
  selectJob: (jobId: string) => void
  searchWeb: (query: string) => Promise<void>
  deleteSource: (sourceId: string) => Promise<void>
  clearSources: () => Promise<void>
  pauseJob: (jobId: string) => Promise<void>
  resumeJob: (jobId: string) => Promise<void>
  cancelJob: (jobId: string) => Promise<void>
  sendReportToChat: (job: DeepResearchJob) => Promise<void>
  handoffToVideoStudio: (job?: DeepResearchJob) => Promise<void>
  prepareTurn: NativeChatStructuredPrepareTurn | undefined
}

export function useGeneralChatResearch({
  sessionId,
  agent,
  target,
  hostId,
  pairingRevision,
  enabled = true
}: {
  sessionId?: string
  agent?: string
  target: RuntimeClientTarget
  hostId?: ExecutionHostId
  pairingRevision?: number
  enabled?: boolean
}): GeneralChatResearchController {
  const t = useTranslate()
  const [openPanel, setOpenPanel] = useState<'sources' | 'research' | null>(null)
  const [searching, setSearching] = useState(false)
  const [busyAction, setBusyAction] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const {
    sources,
    setSources,
    jobs,
    rememberJob,
    selectedJob,
    setSelectedJobId,
    selectedCitations
  } = useGeneralChatResearchData({ enabled, sessionId, target })

  const togglePanel = useCallback((panel: 'sources' | 'research') => {
    setOpenPanel((prev) => (prev === panel ? null : panel))
  }, [])

  const searchWeb = useCallback(
    async (query: string) => {
      if (!sessionId) {
        return
      }
      setSearching(true)
      setError(null)
      await searchGeneralChatWebForTarget(target, {
        sessionId,
        query,
        maxResults: 5,
        fetchTopPages: 3
      })
        .then((result) => {
          setSources(result.allSessionSources)
        })
        .catch((err) => {
          setError(err instanceof Error ? err.message : 'Web search failed')
        })
      setSearching(false)
    },
    [sessionId, setSources, target]
  )

  const deleteSource = useCallback(
    async (sourceId: string) => {
      if (!sessionId) {
        return
      }
      setBusyAction('delete-source')
      await deleteGeneralChatSourceForTarget(target, sessionId, sourceId)
        .then((res) => setSources(res.sources))
        .catch(() => undefined)
      setBusyAction(null)
    },
    [sessionId, setSources, target]
  )

  const clearSources = useCallback(async () => {
    if (!sessionId) {
      return
    }
    setBusyAction('clear-sources')
    await clearGeneralChatSourcesForTarget(target, sessionId)
      .then((res) => setSources(res.sources))
      .catch(() => undefined)
    setBusyAction(null)
  }, [sessionId, setSources, target])

  const updateJob = useCallback(
    async (jobId: string, action: typeof pauseGeneralChatDeepResearchForTarget) => {
      setBusyAction('update-research')
      setError(null)
      await action(target, jobId)
        .then(({ job }) => rememberJob(job))
        .catch((err) =>
          setError(
            err instanceof Error
              ? err.message
              : t('generalChat.research.updateFailed', 'Could not update the Deep Research job.')
          )
        )
        .finally(() => setBusyAction(null))
    },
    [rememberJob, t, target]
  )

  const sendReportToChat = useCallback(
    async (job: DeepResearchJob) => {
      if (!sessionId || !job.reportMarkdown) {
        return
      }
      setBusyAction('send-report')
      setError(null)
      const sent = sendStructuredAgentSessionMessage({
        sessionId,
        target,
        text: `Summarize and build on this verified Deep Research brief:\n\n${job.reportMarkdown}`
      })
      if (!sent) {
        setError(
          t(
            'generalChat.research.chatBusy',
            'The chat is handling another message. Try again shortly.'
          )
        )
      } else {
        await sent.outcome
      }
      setBusyAction(null)
    },
    [sessionId, t, target]
  )

  const handoffToVideoStudio = useCallback(
    async (job?: DeepResearchJob) => {
      setBusyAction('handoff-video')
      setError(null)
      await handoffGeneralChatToVideoStudioForTarget(target, {
        jobId: job?.id,
        sessionId,
        aspectRatio: '16:9',
        durationSeconds: 45,
        engine: 'hyperframes'
      })
        .then(({ projectId }) => {
          const targetHostId =
            hostId ?? (target.kind === 'local' ? 'local' : `runtime:${target.environmentId}`)
          const selection = useVideoStudioSelection.getState()
          selection.selectHost(targetHostId)
          selection.selectProject(targetHostId, { id: projectId, pairingRevision })
          useAppStore.getState().openVideoStudioPage()
        })
        .catch((err) => {
          setError(err instanceof Error ? err.message : 'Could not create Video Studio project')
        })
      setBusyAction(null)
    },
    [hostId, pairingRevision, sessionId, target]
  )

  const openResearchJob = useCallback(
    (job: DeepResearchJob) => {
      rememberJob(job)
      setSelectedJobId(job.id)
      setOpenPanel('research')
    },
    [rememberJob, setSelectedJobId]
  )
  const clearError = useCallback(() => setError(null), [])
  const { mode, setMode, preparingMode, prepareTurn } = useGeneralChatToolTurn({
    agent,
    sessionId,
    target,
    pairingRevision,
    onStart: clearError,
    onJob: openResearchJob,
    onSources: setSources
  })

  return {
    mode,
    setMode,
    openPanel,
    togglePanel,
    sources,
    jobs,
    selectedJob,
    selectedCitations,
    searching: searching || preparingMode === 'web-search',
    preparing: preparingMode !== null,
    busyAction: preparingMode === 'deep-research' ? 'start-research' : busyAction,
    error,
    selectJob: setSelectedJobId,
    searchWeb,
    deleteSource,
    clearSources,
    pauseJob: (jobId) => updateJob(jobId, pauseGeneralChatDeepResearchForTarget),
    resumeJob: (jobId) => updateJob(jobId, resumeGeneralChatDeepResearchForTarget),
    cancelJob: (jobId) => updateJob(jobId, cancelGeneralChatDeepResearchForTarget),
    sendReportToChat,
    handoffToVideoStudio,
    prepareTurn
  }
}
