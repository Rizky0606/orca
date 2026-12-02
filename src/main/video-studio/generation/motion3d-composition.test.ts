import { expect, it } from 'vitest'
import { VideoStudioProjectSchema } from '../../../shared/video-studio/video-studio-project'
import { buildMotion3dComposition } from './motion3d-composition'
import { GeneratedSceneMotionSchema } from './motion3d-assets'

const motion = GeneratedSceneMotionSchema.parse({
  assets: [{ assetId: 'paper' }],
  camera: { position: [3, 2, 5], target: [0, 0, 0] },
  tracks: [
    {
      target: { assetId: 'paper' },
      property: 'rotation',
      axis: 'y',
      keyframes: [
        { at: 0, value: 0 },
        { at: 1, value: 1 }
      ]
    }
  ],
  beats: [{ at: 0.5, action: 'Paper turns' }]
})

it('renders untrusted model text as literal text without changing the stage script', () => {
  const project = VideoStudioProjectSchema.parse({
    id: 'motion3d-fixture',
    title: '<i>Title</i>',
    prompt: '',
    aspectRatio: '9:16',
    durationSeconds: 5,
    workflowStage: 'production',
    createdAt: 0,
    updatedAt: 0
  })
  const shot = {
    heading: 'Heading',
    narration: 'Narration',
    motion,
    durationSeconds: 5,
    audioSeconds: 4
  }
  const ordinary = buildMotion3dComposition(project, [shot])
  const untrusted = buildMotion3dComposition(project, [
    { ...shot, heading: '<b>Heading</b>', narration: '</p><b>Caption</b>&' }
  ])

  expect(untrusted.indexHtml).toContain('<title>&lt;i&gt;Title&lt;/i&gt;</title>')
  expect(untrusted.scenes[0]).toContain('<h1>&lt;b&gt;Heading&lt;/b&gt;</h1>')
  expect(untrusted.indexHtml).toContain('&lt;/p&gt;&lt;b&gt;Caption&lt;/b&gt;&amp;')
  expect(untrusted.stageJs).toBe(ordinary.stageJs)
})

it('mounts a Remotion visual and its narration in the same frame slot', () => {
  const project = VideoStudioProjectSchema.parse({
    id: 'hybrid-fixture',
    title: 'Energy comparison',
    prompt: '',
    aspectRatio: '9:16',
    durationSeconds: 7,
    workflowStage: 'production',
    createdAt: 0,
    updatedAt: 0
  })
  const result = buildMotion3dComposition(project, [
    {
      heading: 'Power plug',
      narration: 'The plug powers the standby circuit.',
      motion,
      durationSeconds: 3,
      audioSeconds: 2
    },
    {
      heading: 'Energy comparison',
      narration: 'The bars compare standby power.',
      engine: 'remotion',
      durationSeconds: 4,
      audioSeconds: 3
    }
  ])

  expect(result.productionPlan.scenes[1]).toMatchObject({
    engine: 'remotion',
    startFrame: 90,
    durationFrames: 120,
    renderedVisualFile: 'assets/video/scene-2.mp4'
  })
  expect(result.indexHtml).toContain(
    'src="./assets/video/scene-2.mp4" data-start="3" data-duration="4"'
  )
  expect(result.indexHtml).toContain('src="./assets/audio/scene-2.wav" data-start="3"')
  expect(result.productionPlan.scenes[0].assetFiles).toEqual(['assets/generated/paper.json'])
})
