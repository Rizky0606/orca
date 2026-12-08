import { expect, it } from 'vitest'
import {
  VideoStudioRenderRecordSchema,
  type VideoStudioRenderRecord
} from '../../../shared/video-studio/video-studio-project'
import { VideoEngineCheckResultSchema } from '../../../shared/video-studio/video-studio-validation-contract'
import type { VideoEngineProcessDeps } from '../engines/video-render-engine'
import { renderVideoProducerDraft } from './video-producer-render'

const fingerprint = 'a'.repeat(64)
const check = VideoEngineCheckResultSchema.parse({
  passed: true,
  status: 'passed',
  engine: 'hyperframes',
  inputFingerprint: fingerprint,
  errors: [],
  warnings: [],
  findings: [],
  sectionStatuses: {},
  skippedChecks: [],
  productionGate: { allowed: true, blockingReasons: [] },
  summary: '',
  checkedAt: 0
})

it.each([
  ['stalled', 'draft', ['scene-2', 'scene-2']],
  ['repaired', 'final', ['scene-2']],
  ['fallback', 'draft', []],
  ['moving', 'final', []],
  ['unavailable', 'draft', []]
] as const)('exports or retains a draft for %s motion evidence', async (state, kind, retried) => {
  const scenes = [
    { sceneId: 'scene-1', startSeconds: 0, durationSeconds: 4 },
    { sceneId: 'scene-2', startSeconds: 4, durationSeconds: 4 }
  ].map((scene) => ({
    ...scene,
    narration: 'The wheel turns.',
    action: 'Turn the wheel.',
    usesFallbackMotion: state === 'fallback' && scene.sceneId === 'scene-2'
  }))
  const records: VideoStudioRenderRecord[] = []
  const revised: string[] = []
  const resolveCommand: VideoEngineProcessDeps['resolveCommand'] = async () =>
    state === 'unavailable' ? null : 'ffmpeg'
  const runProcess: VideoEngineProcessDeps['runProcess'] = async ({ args }) => {
    const start = Number(args[args.indexOf('-ss') + 1])
    const stalled = start >= 4 && (state === 'stalled' || (state === 'repaired' && !revised.length))
    return {
      code: 0,
      signal: null,
      timedOut: false,
      stdout: 'frame=8\nprogress=end\n',
      stderr: stalled ? 'lavfi.freezedetect.freeze_start: 0\n' : ''
    }
  }
  const result = await renderVideoProducerDraft({
    prepared: {
      project: {
        id: 'bike',
        title: 'Bike',
        prompt: '',
        aspectRatio: '9:16',
        durationSeconds: 8,
        workflowStage: 'production',
        engine: 'hyperframes',
        fps: 30,
        renders: [],
        createdAt: 0,
        updatedAt: 0
      },
      inputFingerprint: fingerprint,
      check,
      reviewScenes: scenes,
      revise: async (_revision, findings) => {
        revised.push(...findings.map(({ sceneId }) => sceneId))
        return { inputFingerprint: fingerprint, check, reviewScenes: scenes }
      }
    },
    renderId: 'first-render',
    signal: new AbortController().signal,
    deps: {
      resolveCommand,
      runProcess,
      hydrateShellPath: async () => {},
      allocateLoopbackPort: async () => 0,
      runProcessStreaming: async () => {
        throw new Error('unexpected streaming subprocess')
      },
      spawnPreviewStream: () => {
        throw new Error('unexpected preview')
      },
      statFile: async () => null,
      removeFile: async () => {}
    },
    pathFor: async ({ fileName }) => fileName,
    installApproval: async () => {},
    render: async (id, quality) =>
      VideoStudioRenderRecordSchema.parse({
        id,
        quality,
        engine: 'hyperframes',
        fileName: `${id}.mp4`,
        durationSeconds: 8,
        width: 1080,
        height: 1920,
        fps: 30,
        createdAt: 0,
        sizeBytes: 100,
        review: { sampledSeconds: 8, hasAudio: true, actualFps: 30, findings: [] }
      }),
    save: async (record) => {
      records.push(record)
    },
    stage: () => {}
  })

  expect(result.producer?.kind).toBe(kind)
  expect(revised).toEqual(retried)
  expect(records.filter(({ quality }) => quality === 'delivery')).toHaveLength(
    kind === 'final' ? 1 : 0
  )
  if (state === 'stalled' || state === 'fallback') {
    expect(result.producer?.findings.map(({ sceneId }) => sceneId)).toEqual(['scene-2'])
  }
})
