import * as z from 'zod'
import { isPluginRepositoryPath } from '../plugins/installation/plugin-path-safety'
import { VideoStudioEngineSchema } from './video-studio-project'
import { SceneIdSchema } from './video-studio-storyboard-contract'

export const VIDEO_STUDIO_PRODUCTION_PLAN_FILE = 'production-plan.json'

const ProjectFile = z
  .string()
  .max(512)
  .regex(/^(?:[A-Za-z0-9_-][A-Za-z0-9_.-]*\/)*[A-Za-z0-9_-][A-Za-z0-9_.-]*$/)

export const VideoStudioProductionPlanSchema = z
  .strictObject({
    schemaVersion: z.literal(1),
    producer: z.literal(true).optional(),
    fps: z.int().min(12).max(120),
    width: z.int().positive().max(8192),
    height: z.int().positive().max(8192),
    totalFrames: z
      .int()
      .positive()
      .max(3600 * 120),
    scenes: z
      .array(
        z.strictObject({
          sceneId: SceneIdSchema,
          engine: VideoStudioEngineSchema,
          startFrame: z.int().nonnegative(),
          durationFrames: z.int().positive(),
          compositionFile: ProjectFile,
          assetFiles: z.array(ProjectFile).max(12).optional(),
          visualMode: z.enum(['code', 'json-fallback']).optional(),
          sceneCodeFile: ProjectFile.optional(),
          engineReason: z.string().max(250).optional(),
          renderedVisualFile: ProjectFile.optional(),
          narrationFile: ProjectFile.optional(),
          openMotionPresetFile: z.string().max(512).refine(isPluginRepositoryPath).optional()
        })
      )
      .min(1)
      .max(1024)
  })
  .superRefine(({ scenes, totalFrames }, ctx) => {
    let nextFrame = 0
    const ids = new Set<string>()
    for (const [index, scene] of scenes.entries()) {
      if (ids.has(scene.sceneId)) {
        ctx.addIssue({
          code: 'custom',
          path: ['scenes', index, 'sceneId'],
          message: 'Duplicate scene'
        })
      }
      ids.add(scene.sceneId)
      if (scene.startFrame !== nextFrame) {
        ctx.addIssue({
          code: 'custom',
          path: ['scenes', index, 'startFrame'],
          message: `Expected start frame ${nextFrame}`
        })
      }
      nextFrame += scene.durationFrames
    }
    if (nextFrame !== totalFrames) {
      ctx.addIssue({
        code: 'custom',
        path: ['totalFrames'],
        message: 'Scene durations must fill the timeline'
      })
    }
  })

export type VideoStudioProductionPlan = z.infer<typeof VideoStudioProductionPlanSchema>
