import * as z from 'zod'

export const VideoStudioRenderFindingCodeSchema = z.enum([
  'probe_unavailable',
  'unreadable_output',
  'missing_video',
  'missing_duration',
  'duration_mismatch',
  'video_ends_early',
  'frame_rate_mismatch',
  'sampling_unavailable',
  'decode_failed',
  'dark_segment',
  'static_segment',
  'silent_segment'
])

const VideoStudioRenderFindingSchema = z.object({
  code: VideoStudioRenderFindingCodeSchema,
  severity: z.enum(['error', 'warning']),
  startSeconds: z.number().nonnegative().optional()
})
export type VideoStudioRenderFinding = z.infer<typeof VideoStudioRenderFindingSchema>

export const VideoStudioRenderReviewSchema = z.object({
  findings: z.array(VideoStudioRenderFindingSchema),
  sampledSeconds: z.number().nonnegative(),
  hasAudio: z.boolean().optional(),
  actualFps: z.number().positive().optional()
})
export type VideoStudioRenderReview = z.infer<typeof VideoStudioRenderReviewSchema>
