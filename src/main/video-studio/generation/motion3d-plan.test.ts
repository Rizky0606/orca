import { expect, it } from 'vitest'
import { parseMotion3dPlan } from './motion3d-plan'
import { VideoStudioStartRenderParams } from '../../../shared/video-studio/video-studio-rpc-contract'

it('accepts scene content but rejects model-selected files, code and visuals', () => {
  const shot = {
    heading: 'Daya siaga',
    narration: 'Sebagian televisi memakai daya siaga.',
    visual: 'tv'
  }
  const plan = {
    title: 'Daya siaga',
    idea: 'Cara menghemat listrik',
    language: 'id',
    shots: [shot, shot, shot]
  }
  expect(parseMotion3dPlan(JSON.stringify(plan)).shots[0]).toEqual(shot)
  const directed = { ...shot, cameraMove: 'push-in', transitionIn: 'fade' }
  expect(
    parseMotion3dPlan(JSON.stringify({ ...plan, shots: [directed, shot, shot] })).shots[0]
  ).toEqual(directed)
  for (const field of [
    { path: '../index.html' },
    { code: 'alert(1)' },
    { visual: '../asset' },
    { cameraMove: 'arbitrary-movement' },
    { transitionIn: 'arbitrary-transition' }
  ]) {
    expect(() =>
      parseMotion3dPlan(JSON.stringify({ ...plan, shots: [{ ...shot, ...field }, shot, shot] }))
    ).toThrow('video_studio_auto_3d_plan_invalid')
  }
})

it('accepts explicit manual and automatic production requests for full generation only', () => {
  const base = { projectId: 'project', generate3d: true }
  const generation = { modelId: 'model-a', idea: { mode: 'manual', text: 'Explain tides' } }
  expect(VideoStudioStartRenderParams.safeParse({ ...base, generation }).success).toBe(true)
  expect(
    VideoStudioStartRenderParams.safeParse({
      ...base,
      generation: { modelId: 'model-a', idea: { mode: 'auto' } }
    }).success
  ).toBe(true)
  expect(VideoStudioStartRenderParams.safeParse({ projectId: 'project', generation }).success).toBe(
    false
  )
  expect(
    VideoStudioStartRenderParams.safeParse({
      ...base,
      generation: { idea: { mode: 'manual', text: ' ' } }
    }).success
  ).toBe(false)
})
