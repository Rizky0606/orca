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
import { prepareMotion3dProject } from './generation/motion3d-generation'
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

export async function startVerifiedProjectRender(params: {
  project: VideoStudioProject
  projectDir: string
  quality: VideoStudioRenderQuality
  options?: VideoStudioRenderOptions
  adapter: VideoRenderEngineAdapter
  engineDeps: VideoEngineProcessDeps
  services: Pick<VideoStudioHostServices, 'trustStore' | 'locks' | 'tx'>
  lastChecks: Map<string, VideoEngineCheckResult>
  watchProject: () => Promise<void>
  getCatalog: () => Promise<VideoStudioCatalog>
  beforeExecutionSpawn?: (projectId: string, projectDir: string) => Promise<void>
  jobs: Map<string, ActiveJobEntry>
  notify: () => void
}): Promise<VideoStudioRenderJobSnapshot> {
  const { project, projectDir, quality, options, adapter, engineDeps, services, jobs, notify } =
    params
  const { trustStore, locks, tx } = services
  const generate3d = options?.generate3d
  const previousJob = jobs.get(project.id)
  const lastCheck = params.lastChecks.get(project.id)
  if (
    previousJob?.abortController ||
    (previousJob && ACTIVE_JOB_STATUSES.has(previousJob.snapshot.status))
  ) {
    throw new Error('video_studio_job_already_running')
  }
  const renderId = randomUUID()
  const abortController = new AbortController()
  const entry: ActiveJobEntry = {
    abortController,
    snapshot: {
      projectId: project.id,
      renderId,
      kind: 'render',
      engine: project.engine,
      quality,
      status: 'rendering',
      ...(generate3d
        ? { stageLabel: options.generation?.idea ? 'generate_research' : 'generate_idea' }
        : { progressPercent: 0 }),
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

  if (generate3d) {
    entry.promise = prepareMotion3dProject({
      project,
      projectDir,
      adapter,
      deps: engineDeps,
      trustStore,
      locks,
      tx,
      signal: abortController.signal,
      generation: options.generation,
      stage: (stageLabel) => {
        if (!abortController.signal.aborted) {
          entry.snapshot = { ...entry.snapshot, stageLabel }
          notify()
        }
      }
    })
      .then(async (prepared) => {
        await trustStore.approveProjectExecution({
          projectId: project.id,
          projectDir,
          trustState: 'approved-render',
          inputFingerprint: prepared.inputFingerprint
        })
        const catalog = await params.getCatalog()
        await catalog.update({
          id: project.id,
          changes: {
            durationSeconds: prepared.project.durationSeconds,
            workflowStage: 'production'
          }
        })
        params.lastChecks.set(project.id, prepared.check)
        await params.watchProject()
        return (await launch(prepared.project, prepared.check)).render
      })
      .catch((error: unknown) => {
        onFail(
          error instanceof Error && /^video_studio_[a-z0-9_]+$/.test(error.message)
            ? error
            : new Error('video_studio_auto_3d_composition_failed', { cause: error })
        )
      })
    notify()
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
