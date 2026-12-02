import { randomUUID } from 'node:crypto'
import type {
  VideoStudioRenderQuality,
  VideoStudioRenderRecord
} from '../../../shared/video-studio/video-studio-project'
import type { VideoEngineCheckResult } from '../../../shared/video-studio/video-studio-validation-contract'
import type { VideoEngineProcessDeps } from '../engines/video-render-engine'
import type { PreparedMotion3dProject, VerifiedProducerComposition } from './motion3d-generation'
import { reviewGeneratedVideoDraft, type CreativeReviewResult } from './video-studio-creative-qa'
import { technicalVideoReview } from './video-producer-review-gate'
import { configuredProducerVisionModel } from './video-producer-vision-config'

type ProducerRenderOutput = {
  deps: VideoEngineProcessDeps
  pathFor: (record: VideoStudioRenderRecord) => Promise<string>
  save: (record: VideoStudioRenderRecord) => Promise<void>
}

export async function renderVideoProducerDraft(
  params: {
    prepared: PreparedMotion3dProject
    renderId: string
    consent?: string
    signal: AbortSignal
    render: (
      id: string,
      quality: VideoStudioRenderQuality,
      check: VideoEngineCheckResult
    ) => Promise<VideoStudioRenderRecord>
    installApproval: (input: {
      inputFingerprint: string
      check: VideoEngineCheckResult
    }) => Promise<void>
    stage: (label: string, progressPercent?: number) => void
  } & ProducerRenderOutput
): Promise<VideoStudioRenderRecord> {
  const { prepared, consent, deps, signal, render, pathFor, installApproval, save, stage } = params
  const model = consent ? configuredProducerVisionModel() : undefined
  let revision = prepared.inputFingerprint
  let check = prepared.check
  let scenes = prepared.reviewScenes
  let id = params.renderId
  for (let attempt = 0; ; attempt++) {
    stage('producer_render_draft', 0)
    const record = await render(id, 'draft', check)
    signal.throwIfAborted()
    const technicalError = technicalVideoReview(record)
    stage('producer_review_draft')
    const review: CreativeReviewResult =
      technicalError || !model
        ? { status: 'manual', findings: [], reason: technicalError ?? 'not_enabled' }
        : await reviewGeneratedVideoDraft({
            model,
            consent,
            outputPath: await pathFor(record),
            scenes,
            deps,
            signal
          })
    signal.throwIfAborted()
    const draft = {
      ...record,
      producer: {
        kind: 'draft' as const,
        revision,
        creative: review.status,
        findings: review.findings,
        manualReason: review.reason
      }
    }
    await save(draft)
    if (!technicalError && review.status === 'revision' && attempt === 0) {
      stage('producer_revise')
      let revised: VerifiedProducerComposition | null
      try {
        revised = await prepared.revise(revision, review.findings)
      } catch (error) {
        signal.throwIfAborted()
        if (error instanceof Error && error.message === 'video_studio_producer_stale_draft') {
          throw error
        }
        return draft
      }
      if (revised) {
        await installApproval(revised)
        revision = revised.inputFingerprint
        check = revised.check
        scenes = revised.reviewScenes
        id = randomUUID()
        continue
      }
    }
    if (technicalError || review.status !== 'passed') {
      return draft
    }
    stage('producer_render_final', 0)
    const final = await render(randomUUID(), 'delivery', check)
    signal.throwIfAborted()
    return finalizeProducerRender(final, revision, 'passed', params)
  }
}

export async function finalizeProducerRender(
  record: VideoStudioRenderRecord,
  revision: string,
  creative: 'passed' | 'approved',
  ops: ProducerRenderOutput
): Promise<VideoStudioRenderRecord> {
  const error = technicalVideoReview(record)
  if (error) {
    await ops.deps.removeFile(await ops.pathFor(record)).catch(() => {})
    throw new Error(error)
  }
  const final = {
    ...record,
    producer: { kind: 'final' as const, revision, creative, findings: [] }
  }
  await ops.save(final)
  return final
}
