import * as z from 'zod'
import { VideoStudioGenerationSchema } from './video-studio-generation-contract'
import { VideoStudioProjectId, VideoStudioRenderQualitySchema } from './video-studio-project'
export const VideoStudioStartRenderParams = z
  .strictObject({
    projectId: VideoStudioProjectId,
    quality: VideoStudioRenderQualitySchema.default('looks'),
    generate3d: z.boolean().optional(),
    generation: VideoStudioGenerationSchema.optional(),
    approveDraftRenderId: z.string().uuid().optional(),
    startSeconds: z.number().nonnegative().optional(),
    endSeconds: z.number().positive().optional()
  })
  .refine(
    (v) =>
      v.startSeconds === undefined || v.endSeconds === undefined || v.endSeconds > v.startSeconds,
    {
      message: 'endSeconds must be greater than startSeconds',
      path: ['endSeconds']
    }
  )
  .refine((v) => !v.generate3d || (v.startSeconds === undefined && v.endSeconds === undefined), {
    message: 'Automatic 3D generation renders the full video',
    path: ['generate3d']
  })
  .refine((v) => v.generation === undefined || v.generate3d === true, {
    message: 'Generation settings require generate3d',
    path: ['generation']
  })
  .refine(
    (v) =>
      v.approveDraftRenderId === undefined ||
      (!v.generate3d && v.startSeconds === undefined && v.endSeconds === undefined),
    {
      message: 'Final approval requires a full render of the reviewed draft',
      path: ['approveDraftRenderId']
    }
  )
export type VideoStudioStartRenderParams = z.infer<typeof VideoStudioStartRenderParams>
export type VideoStudioRenderOptions = Omit<
  z.infer<typeof VideoStudioStartRenderParams>,
  'projectId' | 'quality'
>
