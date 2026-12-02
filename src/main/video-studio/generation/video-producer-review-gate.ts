import { readFile } from 'node:fs/promises'
import { VIDEO_STUDIO_PRODUCTION_PLAN_FILE } from '../../../shared/video-studio/video-studio-production-plan'
import { resolveContainedPath } from '../video-studio-path-containment'
import type { VideoStudioRenderRecord } from '../../../shared/video-studio/video-studio-project'

export async function isVideoProducerProject(projectDir: string): Promise<boolean> {
  const path = await resolveContainedPath(projectDir, VIDEO_STUDIO_PRODUCTION_PLAN_FILE)
  const raw = await readFile(path, 'utf8').catch(() => '')
  if (!raw) {
    return false
  }
  try {
    const parsed: unknown = JSON.parse(raw)
    return (
      typeof parsed === 'object' &&
      parsed !== null &&
      'producer' in parsed &&
      parsed.producer === true
    )
  } catch {
    return false
  }
}

export function technicalVideoReview(record: VideoStudioRenderRecord): string | undefined {
  const { review } = record
  if (
    !review ||
    review.sampledSeconds <= 0 ||
    review.actualFps === undefined ||
    review.hasAudio === undefined
  ) {
    return 'video_studio_producer_incomplete_review'
  }
  if (!review.hasAudio) {
    return 'video_studio_producer_missing_audio'
  }
  if (
    review.findings.some(
      ({ code, severity }) =>
        severity === 'error' ||
        code === 'frame_rate_mismatch' ||
        code === 'sampling_unavailable' ||
        code === 'probe_unavailable'
    )
  ) {
    return 'video_studio_producer_technical_review_failed'
  }
  return undefined
}

export function requireReviewedDraft(
  records: readonly VideoStudioRenderRecord[],
  renderId: string,
  revision: string
): VideoStudioRenderRecord {
  const draft = records.findLast(({ producer }) => producer?.kind === 'draft')
  if (!draft || draft.id !== renderId || draft.producer?.revision !== revision) {
    throw new Error('video_studio_producer_stale_draft')
  }
  const error = technicalVideoReview(draft)
  if (error) {
    throw new Error(error)
  }
  return draft
}
