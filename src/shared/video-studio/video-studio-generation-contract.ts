import * as z from 'zod'

const Topic = z.string().trim().min(1).max(1500)

export const VideoStudioGenerationSchema = z.strictObject({
  modelId: z.string().trim().min(1).max(256).optional(),
  idea: z
    .discriminatedUnion('mode', [
      z.strictObject({ mode: z.literal('manual'), text: Topic }),
      z.strictObject({ mode: z.literal('auto'), theme: Topic.optional() })
    ])
    .optional()
})

export type VideoStudioGeneration = z.infer<typeof VideoStudioGenerationSchema>
