import type {
  VideoStudioEngineStatus,
  VideoStudioJobsEvent,
  VideoStudioPreviewState,
  VideoStudioRenderJobSnapshot
} from '../../shared/video-studio/video-studio-rpc-contract'

export const MAX_JOB_LOG_LINES = 100

export const ACTIVE_JOB_STATUSES: ReadonlySet<VideoStudioRenderJobSnapshot['status']> = new Set([
  'queued',
  'checking',
  'rendering'
])

export type ActiveJobEntry = {
  snapshot: VideoStudioRenderJobSnapshot
  abortController?: AbortController
  promise?: Promise<void>
}

export function appendJobLogLine(ring: readonly string[], line: string): string[] {
  const trimmed = line.trim()
  if (!trimmed) {
    return [...ring]
  }
  const next = [...ring, trimmed]
  return next.length > MAX_JOB_LOG_LINES ? next.slice(next.length - MAX_JOB_LOG_LINES) : next
}

export function recordProjectJobFailure(params: {
  projectId: string
  entry: ActiveJobEntry
  cancelled: boolean
  error: unknown
  jobs: Map<string, ActiveJobEntry>
  notify: () => void
}): void {
  const { projectId, entry, cancelled, error, jobs, notify } = params
  if (jobs.get(projectId) !== entry) {
    return
  }
  const message = error instanceof Error ? error.message : String(error)
  entry.snapshot = {
    ...entry.snapshot,
    status: cancelled ? 'cancelled' : 'failed',
    completedAt: Date.now(),
    ...(cancelled ? {} : { error: message }),
    logLines: appendJobLogLine(entry.snapshot.logLines, message)
  }
  entry.abortController = undefined
  notify()
}

export function projectVideoStudioJobsEvent(params: {
  jobs: ReadonlyMap<string, ActiveJobEntry>
  previews: ReadonlyMap<string, VideoStudioPreviewState>
  engines?: VideoStudioEngineStatus[]
  revision: number
  projectIdFilter?: string
}): VideoStudioJobsEvent {
  const snapshots: VideoStudioRenderJobSnapshot[] = []
  for (const entry of params.jobs.values()) {
    if (!params.projectIdFilter || entry.snapshot.projectId === params.projectIdFilter) {
      snapshots.push(entry.snapshot)
    }
  }
  const previews: Record<string, VideoStudioPreviewState> = {}
  for (const [projectId, state] of params.previews.entries()) {
    if (!params.projectIdFilter || projectId === params.projectIdFilter) {
      previews[projectId] = state
    }
  }
  return {
    revision: params.revision,
    ...(params.engines ? { engines: params.engines } : {}),
    jobs: snapshots,
    previews
  }
}
import type { VideoEngineCheckResult } from '../../shared/video-studio/video-studio-validation-contract'

export function assertRenderValidation(
  check: VideoEngineCheckResult | undefined,
  fingerprint: string
): void {
  if (
    !check ||
    !check.productionGate.allowed ||
    check.stale ||
    check.inputFingerprint !== fingerprint
  ) {
    throw new Error('video_studio_validation_required')
  }
}
