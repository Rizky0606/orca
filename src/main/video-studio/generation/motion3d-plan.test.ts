import { expect, it } from 'vitest'
import { parseMotion3dPlan } from './motion3d-plan'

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
  for (const field of [{ path: '../index.html' }, { code: 'alert(1)' }, { visual: '../asset' }]) {
    expect(() =>
      parseMotion3dPlan(JSON.stringify({ ...plan, shots: [{ ...shot, ...field }, shot, shot] }))
    ).toThrow('video_studio_auto_3d_plan_invalid')
  }
})
