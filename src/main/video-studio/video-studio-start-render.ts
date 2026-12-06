import { randomUUID } from 'node:crypto'
import type {
  VideoStudioProject,
  VideoStudioRenderQuality
} from '../../shared/video-studio/video-studio-project'
import type {
  VideoStudioRenderJobSnapshot,
  VideoStudioRenderOptions
} from '../../shared/video-studio/video-studio-rpc-contract'
import type { VideoEngineCheckResult } from '../../shared/video-studio/video-studio-validation-contract'
import type {
  VideoEngineProcessDeps,
  VideoRenderEngineAdapter
} from './engines/video-render-engine'
import type { VideoProducerSession } from './generation/video-producer-planning'
import { isVideoProducerProject } from './generation/video-producer-review-gate'
import { runVideoProducerJob } from './video-studio-producer-job'
import type { VideoStudioCatalog } from './video-studio-catalog'
import type { VideoStudioHostServices } from './video-studio-host-services'
import { runVideoStudioRenderTask } from './video-studio-job-runner'
import {
  ACTIVE_JOB_STATUSES,
  assertRenderValidation,
  recordProjectJobFailure,
  type ActiveJobEntry
} from './video-studio-job-state'
import { withExecutionVerifiedSnapshot } from './video-studio-trust-store'

export type StartProjectRender = {
  project: VideoStudioProject
  projectDir: string
  quality: VideoStudioRenderQuality
  options?: VideoStudioRenderOptions & { openProducerBot?: (jobId: string) => VideoProducerSession }
  adapter: VideoRenderEngineAdapter
  engineDeps: VideoEngineProcessDeps
  services: Pick<VideoStudioHostServices, 'trustStore' | 'locks' | 'tx'>
  lastChecks: Map<string, VideoEngineCheckResult>
  watchProject: () => Promise<void>
  getCatalog: () => Promise<VideoStudioCatalog>
  beforeExecutionSpawn?: (projectId: string, projectDir: string) => Promise<void>
  jobs: Map<string, ActiveJobEntry>
  notify: () => void
}

export async function startVerifiedProjectRender(
  params: StartProjectRender
): Promise<VideoStudioRenderJobSnapshot> {
  const { project, projectDir, quality, options, adapter, engineDeps, services, jobs, notify } =
    params
  const { trustStore } = services
  const generate3d = options?.generate3d
  const producerProject =
    !generate3d &&
    (project.renders.some(({ producer }) => producer !== undefined) ||
      (await isVideoProducerProject(projectDir)))
  const approveId = options?.approveDraftRenderId
  const scopedSample = options?.startSeconds !== undefined || options?.endSeconds !== undefined
  if (producerProject && !approveId && quality !== 'draft') {
    throw new Error('video_studio_producer_review_required')
  }
  const producerManual =
    !generate3d && (approveId !== undefined || (producerProject && !scopedSample))
  const previousJob = jobs.get(project.id)
  if (
    previousJob?.abortController ||
    (previousJob && ACTIVE_JOB_STATUSES.has(previousJob.snapshot.status))
  ) {
    throw new Error('video_studio_job_already_running')
  }
  const lastCheck = params.lastChecks.get(project.id)
  const renderId = randomUUID()
  const abortController = new AbortController()
  const entry: ActiveJobEntry = {
    abortController,
    snapshot: {
      projectId: project.id,
      renderId,
      kind: 'render',
      engine: project.engine,
      quality: generate3d ? 'delivery' : quality,
      status: 'rendering',
      ...(generate3d ? { stageLabel: 'generate_research' } : { progressPercent: 0 }),
      checkResult: lastCheck,
      logLines: [],
      startedAt: Date.now()
    }
  }
  jobs.set(project.id, entry)
  const onFail = (error: unknown) =>
    recordProjectJobFailure({
      projectId: project.id,
      entry,
      cancelled: abortController.signal.aborted,
      error,
      jobs,
      notify
    })

  async function launch(
    renderProject: VideoStudioProject,
    check: VideoEngineCheckResult | undefined
  ) {
    let catalog!: VideoStudioCatalog
    return withExecutionVerifiedSnapshot(
      trustStore,
      {
        projectId: project.id,
        projectDir,
        mode: 'render',
        prepare: async () => {
          catalog = await params.getCatalog()
          await params.beforeExecutionSpawn?.(project.id, projectDir)
        }
      },
      async (verified) => {
        abortController.signal.throwIfAborted()
        assertRenderValidation(check, verified.inputFingerprint)
        entry.snapshot = {
          ...entry.snapshot,
          ...(generate3d ? { stageLabel: 'compile', checkResult: check } : {})
        }
        notify()
        return {
          render: runVideoStudioRenderTask({
            project: renderProject,
            projectDir,
            renderId,
            fileName: `${renderId}.mp4`,
            quality,
            ...(generate3d ? { workerCount: 1 } : {}),
            startSeconds: options?.startSeconds,
            endSeconds: options?.endSeconds,
            adapter,
            engineDeps,
            catalog,
            entry,
            abortController,
            isCurrent: () => jobs.get(project.id) === entry,
            onUpdate: notify,
            onFail
          })
        }
      }
    )
  }

  if (generate3d || producerManual) {
    runVideoProducerJob(params, entry, abortController, renderId, onFail)
    return entry.snapshot
  }

  try {
    entry.promise = (await launch(project, lastCheck)).render
  } catch (error) {
    if (jobs.get(project.id) === entry) {
      if (previousJob) {
        jobs.set(project.id, previousJob)
      } else {
        jobs.delete(project.id)
      }
    }
    throw error
  }
  return entry.snapshot
}
