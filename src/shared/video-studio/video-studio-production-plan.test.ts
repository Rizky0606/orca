import { expect, it } from 'vitest'
import { VideoStudioProductionPlanSchema } from './video-studio-production-plan'

it('maintains an exact continuous frame timeline across scene engines', () => {
  const plan = {
    schemaVersion: 1,
    fps: 30,
    width: 1080,
    height: 1920,
    totalFrames: 150,
    scenes: [
      {
        sceneId: 'hook',
        engine: 'hyperframes',
        startFrame: 0,
        durationFrames: 61,
        compositionFile: 'compositions/hook.html',
        narrationFile: 'assets/audio/hook.mp3'
      },
      {
        sceneId: 'summary',
        engine: 'remotion',
        startFrame: 61,
        durationFrames: 89,
        compositionFile: 'compositions/summary.tsx'
      }
    ]
  }
  expect(VideoStudioProductionPlanSchema.parse(plan)).toEqual(plan)
  for (const startFrame of [60, 62]) {
    expect(
      VideoStudioProductionPlanSchema.safeParse({
        ...plan,
        scenes: [plan.scenes[0], { ...plan.scenes[1], startFrame }]
      }).success
    ).toBe(false)
  }
  expect(VideoStudioProductionPlanSchema.safeParse({ ...plan, totalFrames: 151 }).success).toBe(
    false
  )
  expect(
    VideoStudioProductionPlanSchema.safeParse({
      ...plan,
      scenes: [plan.scenes[0], { ...plan.scenes[1], compositionFile: '../summary.tsx' }]
    }).success
  ).toBe(false)
})
