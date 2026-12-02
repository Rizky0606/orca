import { expect, it } from 'vitest'
import { VideoStudioStartRenderParams } from '../../../shared/video-studio/video-studio-rpc-contract'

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

it('bounds local reference selection and refuses unsupported Gemini voices', () => {
  const options = { projectId: 'project', generate3d: true }
  const references = ['C:\\videos\\town.mp4', '/home/user/stadium.mp4']
  const narration = { provider: 'gemini', voice: 'Charon' }
  const parse = (generation: unknown) =>
    VideoStudioStartRenderParams.safeParse({ ...options, generation })
  expect(parse({ references, narration }).success).toBe(true)
  expect(parse({ references: [...references, '/another.mp4'], narration }).success).toBe(false)
  expect(parse({ references: [references[0], references[0]] }).success).toBe(false)
  expect(
    parse({ narration: { provider: 'gemini', voice: 'any external voice URL' } }).success
  ).toBe(false)
})
