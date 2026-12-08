import { mkdtemp, realpath, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { setMainHttpClient, type MainHttpClient } from '../../network/http-client'
import type { VideoEngineProcessDeps } from '../engines/video-render-engine'
import type { RepairModel } from '../repair/video-studio-repair-provider'
import {
  reviewGeneratedVideoDraft,
  type CreativeReviewResult,
  type CreativeReviewScene
} from './video-studio-creative-qa'
import {
  configuredProducerVisionModel,
  describeProducerVision
} from './video-producer-vision-config'
import { creativeVisionIdentity } from './video-producer-vision-identity'

const model: RepairModel = {
  id: 'vision-model',
  endpoint: 'https://models.example.test/v1/chat/completions',
  inputUsdPerMillion: 0,
  outputUsdPerMillion: 0
}
const scenes: CreativeReviewScene[] = [
  {
    sceneId: 'intro',
    startSeconds: 0,
    durationSeconds: 4,
    narration: 'Press.',
    action: 'Press down'
  },
  {
    sceneId: 'peel',
    startSeconds: 4,
    durationSeconds: 4,
    narration: 'Peel.',
    action: 'Lift the corner',
    actionTimes: [1, 2.5]
  }
]
const finding = { sceneId: 'peel', atSeconds: 6.5, message: 'The corner is hidden by the caption.' }
const evidence = [
  { sceneId: 'intro', atSeconds: 0.4, visible: 'A flat note and a finger above it.' },
  { sceneId: 'intro', atSeconds: 2, visible: 'The finger depresses the note.' },
  { sceneId: 'intro', atSeconds: 3.6, visible: 'The note is pressed flat.' },
  { sceneId: 'peel', atSeconds: 4.4, visible: 'The note is still on the desk.' },
  { sceneId: 'peel', atSeconds: 5, visible: 'A hand reaches the edge of the note.' },
  { sceneId: 'peel', atSeconds: 6.5, visible: 'The caption obscures the lower corner.' },
  { sceneId: 'peel', atSeconds: 7.6, visible: 'The note is clear of the desk.' }
]
const okProcess = { code: 0, stdout: '', stderr: '', timedOut: false, signal: null }
let root: string
let outputPath: string
let response: () => Response
let frameBytes: number
const tempFrames: string[] = []
const runProcess = vi.fn<VideoEngineProcessDeps['runProcess']>()
const fetch = vi.fn<MainHttpClient['fetch']>()

function provider(answer: unknown, finishReason = 'stop') {
  return new Response(
    JSON.stringify({
      usage: { prompt_tokens: 10, completion_tokens: 5 },
      choices: [{ finish_reason: finishReason, message: { content: JSON.stringify(answer) } }]
    })
  )
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'vision-review-test-'))
  outputPath = join(root, 'private-draft.mp4')
  await writeFile(outputPath, 'draft sent to ffmpeg, never to the provider')
  frameBytes = 128
  tempFrames.length = 0
  response = () => provider({ status: 'revision', findings: [finding], evidence })
  runProcess.mockReset().mockImplementation(async ({ args }) => {
    const destination = args.at(-1)!
    const frame = Buffer.alloc(frameBytes, 0x23)
    frame.set([0xff, 0xd8, 0xff])
    frame.set([0xff, 0xd9], frame.length - 2)
    await writeFile(destination, frame)
    tempFrames.push(destination)
    return okProcess
  })
  fetch.mockReset().mockImplementation(async () => response())
  setMainHttpClient({ fetch, proxySession: () => null })
})

afterEach(async () => {
  setMainHttpClient(null)
  await rm(root, { recursive: true, force: true })
})

function review(overrides: Partial<Parameters<typeof reviewGeneratedVideoDraft>[0]> = {}) {
  return reviewGeneratedVideoDraft({
    model,
    consent: creativeVisionIdentity(model),
    outputPath,
    scenes,
    signal: new AbortController().signal,
    deps: {
      hydrateShellPath: async () => {},
      resolveCommand: async () => 'ffmpeg',
      runProcess,
      allocateLoopbackPort: async () => 0,
      runProcessStreaming: async () => {
        throw new Error('unexpected streaming run')
      },
      spawnPreviewStream: () => {
        throw new Error('unexpected preview')
      },
      statFile: async (path) => stat(path).catch(() => null),
      removeFile: (path) => rm(path, { force: true })
    },
    ...overrides
  })
}

it('does not extract or send frames without consent for the exact model and endpoint', async () => {
  for (const overrides of [
    { consent: undefined },
    { model: { ...model, id: 'other-model' } },
    { model: { ...model, endpoint: `${model.endpoint}?tenant=other` } },
    { model: { ...model, apiKeyEnv: 'OTHER_TENANT_KEY' } }
  ]) {
    expect((await review(overrides)).status).toBe('manual')
  }
  expect(runProcess).not.toHaveBeenCalled()
  expect(fetch).not.toHaveBeenCalled()
})

it('rejects an MP4 URL before running FFmpeg', async () => {
  expect((await review({ outputPath: 'https://media.example.test/draft.mp4' })).status).toBe(
    'manual'
  )
  expect(runProcess).not.toHaveBeenCalled()
  expect(fetch).not.toHaveBeenCalled()
})

it('reviews labeled JPEGs from the local draft and returns findings in draft timeline seconds', async () => {
  expect(await review()).toEqual({ status: 'revision', findings: [finding] })
  const localDraft = await realpath(outputPath)
  const seeks = runProcess.mock.calls.map(([{ args }]) => {
    expect(args[args.indexOf('-protocol_whitelist') + 1]).toBe('file')
    expect(args[args.indexOf('-i') + 1]).toBe(localDraft)
    expect(args).not.toContain('pipe:1')
    return Number(args[args.indexOf('-ss') + 1])
  })
  expect(seeks).toEqual([0.4, 2, 3.6, 4.4, 5, 6.5, 7.6])
  expect(fetch).toHaveBeenCalledTimes(1)
  const [endpoint, init] = fetch.mock.calls[0]!
  expect(endpoint).toBe(model.endpoint)
  expect(init).toMatchObject({ redirect: 'error', credentials: 'omit' })
  const body = String(init?.body)
  expect(body).not.toContain('private-draft.mp4')
  expect(body).not.toContain('draft sent to ffmpeg')
  const content: {
    type: string
    text?: string
    image_url?: { url: string }
  }[] = JSON.parse(body).messages[0].content
  expect(content.flatMap((part) => part.image_url?.url ?? [])).toHaveLength(7)
  for (const part of content.filter((part) => part.type === 'image_url')) {
    expect(part.image_url?.url).toMatch(/^data:image\/jpeg;base64,\/9j\//)
  }
  expect(content.map((part) => part.text).join(' ')).toContain('Lift the corner')
  for (const path of tempFrames) {
    await expect(stat(path)).rejects.toMatchObject({ code: 'ENOENT' })
  }
})

it('does not upload any samples if extraction is incomplete or the evidence exceeds the aggregate budget', async () => {
  runProcess.mockResolvedValueOnce(okProcess)
  expect((await review()).status).toBe('manual')
  frameBytes = 60 * 1024
  const manyScenes = Array.from({ length: 8 }, (_, index) => ({
    ...scenes[0]!,
    sceneId: `scene-${index}`,
    startSeconds: index * 4,
    actionTimes: [1, 2, 3]
  }))
  expect((await review({ scenes: manyScenes })).status).toBe('manual')
  expect(fetch).not.toHaveBeenCalled()
  for (const path of tempFrames) {
    await expect(stat(path)).rejects.toMatchObject({ code: 'ENOENT' })
  }
})

it('requires a complete visual verdict and rejects unknown scenes, unsampled times, and unavailable vision', async () => {
  const good: CreativeReviewResult = { status: 'passed', findings: [] }
  for (const reply of [
    () => provider(good),
    () => provider({ ...good, evidence: evidence.slice(0, 5) }),
    () => provider({ ...good, evidence }, 'length'),
    () => provider({ status: 'revision', evidence, findings: [{ ...finding, sceneId: 'other' }] }),
    () => provider({ status: 'revision', evidence, findings: [{ ...finding, atSeconds: 2 }] }),
    () => provider({ status: 'revision', evidence, findings: [{ ...finding, atSeconds: 6.1 }] }),
    () => new Response('This model does not support images', { status: 400 })
  ]) {
    response = reply
    expect((await review()).status).toBe('manual')
  }
  response = () => provider({ ...good, evidence })
  expect(await review()).toEqual(good)
})

it('reviews all 14 scenes of a long explainer without dropping the final beat', async () => {
  const longExplainer = Array.from({ length: 14 }, (_, index) => ({
    ...scenes[0]!,
    sceneId: `shot-${index + 1}`,
    durationSeconds: 10,
    startSeconds: index * 10
  }))
  response = () =>
    provider({
      status: 'passed',
      findings: [],
      evidence: longExplainer.flatMap(({ sceneId, startSeconds }) =>
        [1, 5, 9].map((offset) => ({
          sceneId,
          atSeconds: startSeconds + offset,
          visible: 'A finger visibly presses the note down.'
        }))
      )
    })
  expect(await review({ scenes: longExplainer })).toEqual({ status: 'passed', findings: [] })
})

it('does not upload after cancellation interrupts sampling', async () => {
  const controller = new AbortController()
  runProcess.mockImplementationOnce(async () => {
    controller.abort()
    return okProcess
  })
  await expect(review({ signal: controller.signal })).rejects.toHaveProperty('name', 'AbortError')
  expect(fetch).not.toHaveBeenCalled()
})

it('accepts optional depthAndFraming rubric score and averages all five dimensions', async () => {
  const rubric = {
    actionLegibility: 9,
    subjectClarity: 8,
    subtitleContrast: 9,
    beatAlignment: 8,
    depthAndFraming: 6
  }
  response = () => provider({ status: 'passed', findings: [], evidence, rubric })
  expect(await review()).toEqual({ status: 'passed', findings: [], rubric, qaScore: 8 })
  const [, init] = fetch.mock.calls[0]!
  expect(String(init?.body)).toContain('depthAndFraming')
})

it('parses a Markdown-fenced JSON vision verdict without degrading to manual', async () => {
  const payload = { status: 'passed', findings: [], evidence }
  response = () =>
    new Response(
      JSON.stringify({
        usage: { prompt_tokens: 10, completion_tokens: 5 },
        choices: [
          {
            finish_reason: 'stop',
            message: { content: `\`\`\`json\n${JSON.stringify(payload, null, 2)}\n\`\`\`` }
          }
        ]
      })
    )
  expect(await review()).toEqual({ status: 'passed', findings: [] })
})

it('auto-detects Gemini vision model via GEMINI_API_KEY when ORCA_VIDEO_STUDIO_VISION_MODEL is unset', () => {
  const keys = [
    'ORCA_VIDEO_STUDIO_VISION_MODEL',
    'ORCA_VIDEO_STUDIO_VISION_ENDPOINT',
    'ORCA_VIDEO_STUDIO_VISION_KEY_ENV',
    'GEMINI_API_KEY'
  ] as const
  const saved = Object.fromEntries(keys.map((key) => [key, process.env[key]]))
  try {
    for (const key of keys) {
      delete process.env[key]
    }
    expect(configuredProducerVisionModel()).toBeUndefined()
    expect(describeProducerVision()).toBeUndefined()

    process.env.GEMINI_API_KEY = 'test-gemini-key'
    const auto = configuredProducerVisionModel()
    expect(auto).toEqual({
      id: 'gemini-2.5-flash',
      endpoint: 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions',
      apiKeyEnv: 'GEMINI_API_KEY',
      inputUsdPerMillion: 0,
      outputUsdPerMillion: 0,
      tokenLimitParameter: 'max_completion_tokens'
    })
    expect(describeProducerVision()).toEqual({
      identity: creativeVisionIdentity(auto!),
      provider: 'generativelanguage.googleapis.com',
      modelId: 'gemini-2.5-flash'
    })

    process.env.ORCA_VIDEO_STUDIO_VISION_MODEL = 'custom-vision-model'
    process.env.ORCA_VIDEO_STUDIO_VISION_ENDPOINT = 'https://vision.example.test/v1'
    process.env.ORCA_VIDEO_STUDIO_VISION_KEY_ENV = 'GEMINI_API_KEY'
    expect(configuredProducerVisionModel()).toMatchObject({
      id: 'custom-vision-model',
      endpoint: 'https://vision.example.test/v1/chat/completions',
      apiKeyEnv: 'GEMINI_API_KEY'
    })
  } finally {
    for (const key of keys) {
      if (saved[key] === undefined) {
        delete process.env[key]
      } else {
        process.env[key] = saved[key]
      }
    }
  }
})
