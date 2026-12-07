import { afterEach, expect, it } from 'vitest'
import { VideoStudioStartRenderParams } from '../../../shared/video-studio/video-studio-rpc-contract'
import {
  motion3dFallbackModelsFromHost,
  motion3dModelFromHost,
  resolveDefaultChatProvider
} from './motion3d-plan'
import { DEFAULT_CHAT_API_KEY_ENV, readRepairApiKey } from '../repair/video-studio-repair-provider'

const trackedEnv = [
  'ORCA_VIDEO_STUDIO_CHAT_ENDPOINT',
  'ORCA_VIDEO_STUDIO_CHAT_KEY_ENV',
  'ORCA_VIDEO_STUDIO_CHAT_API_KEY',
  'ORCA_VIDEO_STUDIO_CHAT_MODEL',
  'ORCA_VIDEO_STUDIO_CHAT_MODELS',
  'ORCA_VIDEO_STUDIO_CHAT_FALLBACK_MODELS',
  'ZROUTER_API_KEY',
  'KRYPTONLAB_API_KEY',
  'GEMINI_API_KEY'
] as const

const savedEnv = new Map<string, string | undefined>()

function setEnv(values: Partial<Record<(typeof trackedEnv)[number], string | undefined>>) {
  for (const key of trackedEnv) {
    if (!savedEnv.has(key)) {
      savedEnv.set(key, process.env[key])
    }
    const next = values[key]
    if (next === undefined) {
      delete process.env[key]
    } else {
      process.env[key] = next
    }
  }
}

afterEach(() => {
  for (const [key, value] of savedEnv) {
    if (value === undefined) {
      delete process.env[key]
    } else {
      process.env[key] = value
    }
  }
  savedEnv.clear()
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

it('resolves custom router combo models without leaking raw keys or sending combo ids to ZRouter', () => {
  setEnv({
    ORCA_VIDEO_STUDIO_CHAT_ENDPOINT: 'https://9router.ojixx.my.id/v1',
    ORCA_VIDEO_STUDIO_CHAT_KEY_ENV: 'sk-literal-router-token',
    ORCA_VIDEO_STUDIO_CHAT_MODEL: 'Gratisan',
    ZROUTER_API_KEY: 'zr-backup-key'
  })

  expect(resolveDefaultChatProvider()).toEqual({
    endpoint: 'https://9router.ojixx.my.id/v1/chat/completions',
    apiKeyEnv: DEFAULT_CHAT_API_KEY_ENV
  })

  const primary = motion3dModelFromHost()
  expect(primary).toMatchObject({
    id: 'Gratisan',
    endpoint: 'https://9router.ojixx.my.id/v1/chat/completions',
    apiKeyEnv: DEFAULT_CHAT_API_KEY_ENV
  })
  expect(readRepairApiKey(primary.apiKeyEnv)).toBe('sk-literal-router-token')

  const fallbacks = motion3dFallbackModelsFromHost(primary)
  expect(fallbacks).toEqual([
    expect.objectContaining({
      id: 'gpt-6-luna',
      endpoint: 'https://api.zrouter.dev/v1/chat/completions',
      apiKeyEnv: 'ZROUTER_API_KEY'
    })
  ])
})
