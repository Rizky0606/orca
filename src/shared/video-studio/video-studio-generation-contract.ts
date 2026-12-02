import * as z from 'zod'

const Topic = z.string().trim().min(1).max(1500)

export const VIDEO_STUDIO_GEMINI_VOICES = ['Charon', 'Puck', 'Kore'] as const

const Narration = z.discriminatedUnion('provider', [
  z.strictObject({ provider: z.literal('edge') }),
  z.strictObject({
    provider: z.literal('gemini'),
    voice: z.enum(VIDEO_STUDIO_GEMINI_VOICES).optional()
  })
])

export const VideoStudioGenerationSchema = z.strictObject({
  modelId: z.string().trim().min(1).max(256).optional(),
  botId: z.string().trim().min(1).max(256).optional(),
  visionConsent: z.string().trim().min(1).max(128).optional(),
  narration: Narration.optional(),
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
