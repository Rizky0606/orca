import type {
  VideoStudioProject,
  VideoStudioRenderQuality,
  VideoStudioRenderRecord
} from '../../shared/video-studio/video-studio-project'
import type { VideoEngineCheckResult } from '../../shared/video-studio/video-studio-validation-contract'
import { prepareMotion3dProject } from './generation/motion3d-generation'
import {
  finalizeProducerRender,
  renderVideoProducerDraft
} from './generation/video-producer-render'
import { requireReviewedDraft, technicalVideoReview } from './generation/video-producer-review-gate'
import { resolveVideoStudioRenderOutputFile } from './video-studio-composition-paths'
import {
  appendJobLogLine,
  assertRenderValidation,
  type ActiveJobEntry
} from './video-studio-job-state'
import type { StartProjectRender } from './video-studio-start-render'
import { withExecutionVerifiedSnapshot } from './video-studio-trust-store'

const STAGE_PROGRESS_PERCENT: Record<string, number> = {
  generate_reference: 4,
  generate_research: 8,
  generate_analogy: 18,
  generate_script: 28,
  generate_idea: 38,
  generate_assets: 48,
  generate_narration: 58,
  generate_motion: 68,
  generate_composition: 80,
  generate_check: 86,
  producer_render_draft: 88,
  producer_review_draft: 92,
  producer_revise: 94,
  producer_render_final: 90
}

function describeFailureCause(error: unknown): string {
  if (!(error instanceof Error)) {
    return String(error)
  }
  const cause = error.cause instanceof Error ? error.cause.message : undefined
  return cause && cause !== error.message ? `${error.message}: ${cause}` : error.message
}

export function runVideoProducerJob(
  params: StartProjectRender,
  entry: ActiveJobEntry,
  abortController: AbortController,
  renderId: string,
  onFail: (error: unknown) => void
) {
  const { project, projectDir, options, adapter, engineDeps, services, notify } = params
  const { trustStore, locks, tx } = services
  const generate3d = options?.generate3d
  const approveId = options?.approveDraftRenderId
  const lastCheck = params.lastChecks.get(project.id)
  const signal = abortController.signal
  const pushLog = (line: string) => {
    if (!signal.aborted && line.trim()) {
      entry.snapshot = {
        ...entry.snapshot,
        logLines: appendJobLogLine(entry.snapshot.logLines, line)
      }
      notify()
    }
  }
  const stage = (stageLabel: string, progressPercent?: number) => {
    if (!signal.aborted) {
      const nextProgress =
        progressPercent !== undefined && !(generate3d && progressPercent === 0)
          ? progressPercent
          : (STAGE_PROGRESS_PERCENT[stageLabel] ?? entry.snapshot.progressPercent)
      entry.snapshot = { ...entry.snapshot, stageLabel, progressPercent: nextProgress }
      notify()
    }
  }
  const pathFor = (record: VideoStudioRenderRecord) =>
    resolveVideoStudioRenderOutputFile(projectDir, record.fileName)
  const save = async (record: VideoStudioRenderRecord) => {
    signal.throwIfAborted()
    await (await params.getCatalog()).appendRender(project.id, record)
  }
  const render = (
    renderProject: VideoStudioProject,
    id: string,
    outputQuality: VideoStudioRenderQuality,
    check: VideoEngineCheckResult | undefined
  ) =>
    withExecutionVerifiedSnapshot(
      trustStore,
      {
        projectId: project.id,
        projectDir,
        mode: 'render',
        prepare: () => params.beforeExecutionSpawn?.(project.id, projectDir) ?? Promise.resolve()
      },
      async (verified) => {
        signal.throwIfAborted()
        assertRenderValidation(check, verified.inputFingerprint)
        if (approveId) {
          const draft = requireReviewedDraft(project.renders, approveId, verified.inputFingerprint)
          const file = await engineDeps.statFile(await pathFor(draft))
          if (!file || file.size !== draft.sizeBytes) {
            throw new Error('video_studio_producer_stale_draft')
          }
          await trustStore.assertApprovedForExecution({
            projectId: project.id,
            projectDir,
            mode: 'render'
          })
        }
        entry.snapshot = { ...entry.snapshot, quality: outputQuality, checkResult: check }
        return adapter.renderProject(
          projectDir,
          {
            renderId: id,
            fileName: `${id}.mp4`,
            quality: outputQuality,
            project: renderProject,
            workerCount: 1
          },
          engineDeps,
          ({ progressPercent, logLine }) => {
            if (signal.aborted) {
              return
            }
            const scaledProgress =
              progressPercent !== undefined
                ? generate3d
                  ? Math.min(99, 90 + Math.round((progressPercent / 100) * 9))
                  : progressPercent
                : undefined
            entry.snapshot = {
              ...entry.snapshot,
              ...(scaledProgress !== undefined ? { progressPercent: scaledProgress } : {}),
              ...(logLine ? { logLines: appendJobLogLine(entry.snapshot.logLines, logLine) } : {})
            }
            notify()
          },
          signal
        )
      }
    )
  const installApproval = async (prepared: {
    inputFingerprint: string
    check: VideoEngineCheckResult
  }) => {
    await trustStore.approveProjectExecution({
      projectId: project.id,
      projectDir,
      trustState: 'approved-render',
      inputFingerprint: prepared.inputFingerprint
    })
    params.lastChecks.set(project.id, prepared.check)
  }
  entry.promise = Promise.resolve()
    .then(async () => {
      if (!generate3d) {
        stage(approveId ? 'producer_render_final' : 'producer_render_draft', 0)
        const result = await render(project, renderId, approveId ? 'delivery' : 'draft', lastCheck)
        const revision = lastCheck!.inputFingerprint
        if (approveId) {
          return finalizeProducerRender(result, revision, 'approved', {
            deps: engineDeps,
            pathFor,
            save
          })
        }
        const draft = {
          ...result,
          producer: {
            kind: 'draft' as const,
            revision,
            creative: 'manual' as const,
            findings: [],
            manualReason: technicalVideoReview(result) ?? 'not_enabled'
          }
        }
        await save(draft)
        return draft
      }
      const bot = options?.openProducerBot?.(renderId)
      try {
        const prepared = await prepareMotion3dProject({
          project,
          projectDir,
          adapter,
          deps: engineDeps,
          trustStore,
          locks,
          tx,
          signal,
          generation: options.generation,
          bot,
          stage,
          onLog: pushLog
        })
        await installApproval(prepared)
        const catalog = await params.getCatalog()
        await catalog.update({
          id: project.id,
          changes: {
            title: prepared.project.title,
            durationSeconds: prepared.project.durationSeconds,
            workflowStage: 'production'
          }
        })
        await params.watchProject()
        return await renderVideoProducerDraft({
          prepared,
          projectDir,
          renderId,
          consent: options.generation?.visionConsent,
          autoFinalize: true,
          deps: engineDeps,
          signal,
          render: (id, outputQuality, check) => render(prepared.project, id, outputQuality, check),
          pathFor,
          installApproval,
          save,
          stage
        })
      } finally {
        await bot?.close().catch(() => {})
      }
    })
    .then((record) => {
      signal.throwIfAborted()
      entry.snapshot = {
        ...entry.snapshot,
        status: 'completed',
        stageLabel: record.producer?.kind === 'draft' ? 'producer_review_required' : undefined,
        quality: record.quality,
        progressPercent: 100,
        completedAt: Date.now(),
        record
      }
      entry.abortController = undefined
      notify()
    })
    .catch((error: unknown) => {
      const detail = describeFailureCause(error)
      if (!signal.aborted) {
        pushLog(`[error] ${detail}`)
      }
      const isTimeout = /timed out/i.test(detail)
      const isModelFailure = /Repair provider/i.test(detail)
      const fallbackCode = isTimeout
        ? 'video_studio_llm_timeout'
        : isModelFailure
          ? 'video_studio_auto_3d_model_failed'
          : 'video_studio_auto_3d_composition_failed'
      onFail(
        error instanceof Error && error.message.startsWith('video_studio_')
          ? error
          : new Error(fallbackCode, { cause: error })
      )
    })
  notify()
}
