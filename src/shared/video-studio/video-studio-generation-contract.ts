import * as z from 'zod'

const Topic = z.string().trim().min(1).max(1500)

export const VIDEO_STUDIO_GEMINI_VOICES = ['Charon', 'Puck', 'Kore'] as const
export const MAX_VIDEO_PRODUCER_SHOTS = 20

export const MOTION3D_GENERATION_STAGES = [
  'generate_reference',
  'generate_research',
  'generate_analogy',
  'generate_script',
  'generate_idea',
  'generate_assets',
  'generate_narration',
  'generate_motion',
  'generate_composition',
  'generate_check'
] as const

export const STORY_BEAT_TYPES = [
  'hook',
  'misconception',
  'setup',
  'mechanism',
  'twist',
  'payoff',
  'closing'
] as const
export const StoryBeatTypeSchema = z.enum(STORY_BEAT_TYPES)
export type StoryBeatType = z.infer<typeof StoryBeatTypeSchema>

export const VideoStudioScriptScoreSummarySchema = z.object({
  average: z.number().min(0).max(10),
  passed: z.boolean(),
  rounds: z.number().int().min(1),
  style: z.string().trim().min(1).max(64).optional()
})
export type VideoStudioScriptScoreSummary = z.infer<typeof VideoStudioScriptScoreSummarySchema>

export const VideoStudioProjectMetricsSummarySchema = z.object({
  totalStageDurationMs: z.number().nonnegative(),
  stageDurationsMs: z.record(z.string(), z.number().nonnegative()),
  llmCalls: z.number().int().nonnegative(),
  llmRetries: z.number().int().nonnegative(),
  llmInputTokens: z.number().int().nonnegative(),
  llmOutputTokens: z.number().int().nonnegative(),
  ttsRequests: z.number().int().nonnegative(),
  ttsCacheHits: z.number().int().nonnegative(),
  ttsProvidersUsed: z.array(z.string()),
  scriptScore: z.number().min(0).max(10).optional(),
  qaScore: z.number().min(0).max(10).optional(),
  qaRounds: z.number().int().nonnegative(),
  loudnessLufs: z.number().optional()
})
export type VideoStudioProjectMetricsSummary = z.infer<
  typeof VideoStudioProjectMetricsSummarySchema
>

export const Motion3dGenerationStageSchema = z.enum(MOTION3D_GENERATION_STAGES)
export type Motion3dGenerationStage = z.infer<typeof Motion3dGenerationStageSchema>

export const VideoStudioStageCheckpointStatusSchema = z.enum([
  'ok',
  'failed',
  'invalidated',
  'pending'
])
export type VideoStudioStageCheckpointStatus = z.infer<
  typeof VideoStudioStageCheckpointStatusSchema
>

export const VideoStudioStageCheckpointSummarySchema = z.object({
  stage: Motion3dGenerationStageSchema,
  status: VideoStudioStageCheckpointStatusSchema,
  updatedAt: z.number().optional(),
  durationMs: z.number().nonnegative().optional(),
  error: z.string().optional()
})
export type VideoStudioStageCheckpointSummary = z.infer<
  typeof VideoStudioStageCheckpointSummarySchema
>

const Narration = z.discriminatedUnion('provider', [
  z.strictObject({ provider: z.literal('edge') }),
  z.strictObject({
    provider: z.literal('gemini'),
    voice: z.enum(VIDEO_STUDIO_GEMINI_VOICES).optional()
  }),
  z.strictObject({
    provider: z.literal('kokoro'),
    voice: z.string().trim().min(1).max(128).optional()
  })
])

export const VideoStudioGenerationSchema = z.strictObject({
  modelId: z.string().trim().min(1).max(256).optional(),
  botId: z.string().trim().min(1).max(256).optional(),
  visionConsent: z.string().trim().min(1).max(128).optional(),
  narration: Narration.optional(),
  resumeFromStage: Motion3dGenerationStageSchema.optional(),
  references: z
    .array(
      z
        .string()
        .min(1)
        .max(2048)
        .regex(/\.mp4$/i)
    )
    .min(1)
    .max(2)
    .refine((paths) => new Set(paths).size === paths.length)
    .optional(),
  idea: z
    .discriminatedUnion('mode', [
      z.strictObject({ mode: z.literal('manual'), text: Topic }),
      z.strictObject({ mode: z.literal('auto'), theme: Topic.optional() })
    ])
    .optional()
})

export type VideoStudioGeneration = z.infer<typeof VideoStudioGenerationSchema>
