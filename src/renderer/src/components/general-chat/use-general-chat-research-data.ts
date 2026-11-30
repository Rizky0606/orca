import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type Dispatch,
  type SetStateAction
} from 'react'
import {
  getGeneralChatDeepResearchForTarget,
  listGeneralChatDeepResearchForTarget,
  listGeneralChatSourcesForTarget,
  subscribeGeneralChatDeepResearchForTarget
} from '@/runtime/general-chat/general-chat-client'
import type {
  DeepResearchJob,
  GeneralChatSource
} from '../../../../shared/general-chat/general-chat-contract'
import type { RuntimeClientTarget } from '../../../../shared/remote-runtime/host-catalog/runtime-client-target'

type GeneralChatResearchData = {
  sources: GeneralChatSource[]
  setSources: Dispatch<SetStateAction<GeneralChatSource[]>>
  jobs: DeepResearchJob[]
  rememberJob: (job: DeepResearchJob) => void
  selectedJob: DeepResearchJob | null
  setSelectedJobId: Dispatch<SetStateAction<string | null>>
  selectedCitations: GeneralChatSource[]
}

export function useGeneralChatResearchData({
  enabled,
  sessionId,
  target
}: {
  enabled: boolean
  sessionId?: string
  target: RuntimeClientTarget
}): GeneralChatResearchData {
  const [sources, setSources] = useState<GeneralChatSource[]>([])
  const [jobs, setJobs] = useState<DeepResearchJob[]>([])
  const [selectedJobId, setSelectedJobId] = useState<string | null>(null)
  const [citationSnapshot, setCitationSnapshot] = useState<{
    jobId: string
    sources: GeneralChatSource[]
  } | null>(null)
  const rememberJob = useCallback((job: DeepResearchJob) => {
    setJobs((current) => {
      const existing = current.find((entry) => entry.id === job.id)
      if (existing && existing.updatedAt >= job.updatedAt) {
        return current
      }
      return [job, ...current.filter((entry) => entry.id !== job.id)].sort(
        (a, b) => b.createdAt - a.createdAt
      )
    })
  }, [])
  const refreshSources = useCallback(async () => {
    if (!sessionId) {
      setSources([])
      return
    }
    const result = await listGeneralChatSourcesForTarget(target, sessionId).catch(() => null)
    if (result) {
      setSources(result.sources)
    }
  }, [sessionId, target])

  useEffect(() => {
    if (!enabled || !sessionId) {
      return
    }
    let active = true
    let revision = -1
    void refreshSources()
    void listGeneralChatDeepResearchForTarget(target, sessionId)
      .then((result) => {
        if (active && revision === -1) {
          setJobs(result.jobs)
        }
      })
      .catch(() => undefined)
    let subscription: { unsubscribe: () => void } | undefined
    void subscribeGeneralChatDeepResearchForTarget(
      target,
      { sessionId },
      {
        onEvent: (event) => {
          if (!active || event.revision <= revision) {
            return
          }
          revision = event.revision
          setJobs(event.jobs)
          void refreshSources()
        }
      }
    )
      .then((nextSubscription) => {
        if (active) {
          subscription = nextSubscription
        } else {
          nextSubscription.unsubscribe()
        }
      })
      .catch(() => undefined)
    return () => {
      active = false
      subscription?.unsubscribe()
    }
  }, [enabled, refreshSources, sessionId, target])

  const selectedJob = useMemo(
    () => jobs.find((entry) => entry.id === selectedJobId) ?? jobs[0] ?? null,
    [jobs, selectedJobId]
  )

  useEffect(() => {
    if (!enabled || !selectedJob) {
      return
    }
    let active = true
    void getGeneralChatDeepResearchForTarget(target, selectedJob.id)
      .then((detail) => {
        if (active) {
          setCitationSnapshot({ jobId: selectedJob.id, sources: detail.citations })
        }
      })
      .catch(() => undefined)
    return () => {
      active = false
    }
  }, [enabled, selectedJob, target])

  return {
    sources,
    setSources,
    jobs,
    rememberJob,
    selectedJob,
    setSelectedJobId,
    selectedCitations:
      citationSnapshot?.jobId === selectedJob?.id ? (citationSnapshot?.sources ?? []) : []
  }
}
