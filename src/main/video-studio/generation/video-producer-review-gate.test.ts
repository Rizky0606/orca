import { expect, it } from 'vitest'
import { VideoStudioRenderRecordSchema } from '../../../shared/video-studio/video-studio-project'
import { requireReviewedDraft, technicalVideoReview } from './video-producer-review-gate'

it('does not let a creative approval bypass a damaged or stale draft', () => {
  const revision = 'a'.repeat(64)
  const record = VideoStudioRenderRecordSchema.parse({
    id: 'draft-1',
    engine: 'hyperframes',
    quality: 'draft',
    fileName: 'draft-1.mp4',
    durationSeconds: 10,
    width: 1080,
    height: 1920,
    fps: 30,
    sizeBytes: 100,
    createdAt: 0,
    review: { sampledSeconds: 6, hasAudio: true, actualFps: 30, findings: [] },
    producer: { kind: 'draft', revision, creative: 'manual', findings: [] }
  })
  expect(requireReviewedDraft([record], record.id, revision)).toBe(record)
  expect(() => requireReviewedDraft([record], record.id, 'b'.repeat(64))).toThrow(
    'video_studio_producer_stale_draft'
  )
  const damaged = { ...record, review: { ...record.review!, hasAudio: false } }
  expect(technicalVideoReview(damaged)).toBe('video_studio_producer_missing_audio')
  expect(() => requireReviewedDraft([damaged], record.id, revision)).toThrow(
    'video_studio_producer_missing_audio'
  )
})
