import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import type { VideoEngineProcessDeps } from '../engines/video-render-engine'
import { parseLoudnormJsonOutput, synthesizeProceduralSfxWav } from './motion3d-audio-library'
import { buildDuckingAndLoudnormFilter, buildMotion3dAudioStems } from './motion3d-audio-mastering'
import { summarizeVideoProjectMetrics } from './motion3d-metrics-summary'
import { renderCaptions, stageStyle } from './motion3d-overlay'
import { expandCueToWordTimings, parseProducerNarrationCues } from './producer-narration-cues'
import {
  enqueueUnusedPassingTopics,
  loadTopicQueue,
  markQueuedTopicStatus,
  popNextQueuedTopic
} from './story-engine/topic-queue'

const tempDirs: string[] = []

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

it('builds sidechain ducking + -14 LUFS loudnorm filter, parses loudnorm JSON, and saves separate stems', async () => {
  const filter = buildDuckingAndLoudnormFilter({ hasMusic: true, hasSfx: true })
  expect(filter).toContain('sidechaincompress=')
  expect(filter).toContain('loudnorm=I=-14:TP=-1.5:LRA=11')

  const wav = synthesizeProceduralSfxWav('whoosh')
  expect(wav.toString('ascii', 0, 4)).toBe('RIFF')
  expect(wav.toString('ascii', 8, 12)).toBe('WAVE')

  const measured = parseLoudnormJsonOutput(`
[Parsed_loudnorm_0 @ 0x0] {
  "input_i" : "-14.12",
  "input_tp" : "-1.85",
  "input_lra" : "6.40"
}`)
  expect(measured).toEqual({ integratedLufs: -14.12, truePeakDbtp: -1.85, loudnessRangeLu: 6.4 })

  const workDir = await mkdtemp(join(tmpdir(), 'orca-audio-stems-'))
  tempDirs.push(workDir)
  const libMusic = join(workDir, 'library', 'music')
  await mkdir(libMusic, { recursive: true })
  await writeFile(join(libMusic, 'curious-theme.wav'), synthesizeProceduralSfxWav('chime'))
  await writeFile(join(libMusic, 'LICENSE.txt'), 'CC0 Public Domain')

  const staged = join(workDir, 'staged')
  await mkdir(join(staged, 'assets', 'audio'), { recursive: true })
  const sceneAudio = join(staged, 'assets', 'audio', 'scene-1.wav')
  await writeFile(sceneAudio, synthesizeProceduralSfxWav('pop'))

  const fakeDeps = {
    runProcess: async ({ args }: { args: string[] }) => {
      const outArg = args.at(-1)
      if (outArg && outArg.endsWith('.wav')) {
        await writeFile(outArg, synthesizeProceduralSfxWav('click'))
      }
      const isMeasure = args.some((arg) => arg.includes('print_format=json'))
      return {
        code: 0,
        signal: null,
        stdout: '',
        stderr: isMeasure ? '{"input_i":"-14.05","input_tp":"-1.60","input_lra":"5.10"}' : '',
        timedOut: false
      }
    }
  } as unknown as VideoEngineProcessDeps

  const result = await buildMotion3dAudioStems({
    staged,
    projectDir: workDir,
    durationSeconds: 5,
    mood: 'curious',
    narrationClips: [{ startSeconds: 0, filePath: sceneAudio }],
    sfxPlacements: [{ atSeconds: 1.5, type: 'whoosh' }],
    ffmpeg: 'ffmpeg',
    deps: fakeDeps,
    signal: new AbortController().signal
  })

  expect(result?.manifest.stems).toEqual({
    narration: 'assets/audio/stems/narration.wav',
    music: 'assets/audio/stems/music.wav',
    sfx: 'assets/audio/stems/sfx.wav',
    master: 'assets/audio/stems/master.wav'
  })
  expect(result?.manifest.loudness?.integratedLufs).toBe(-14.05)
  expect(result?.files).toContain('assets/audio/stems/MUSIC-LICENSE.txt')
})

it('renders word-level highlighted captions with keyword emphasis inside 9:16 portrait safe zone', () => {
  const srt = '1\n00:00:00,000 --> 00:00:02,000\nTekukan kecil menumpuk retak mikro.\n'
  const cues = parseProducerNarrationCues(srt, 2.5)
  expect(expandCueToWordTimings(cues[0]!)).toHaveLength(5)
  expect(expandCueToWordTimings({ start: 0, end: 2, text: 'Hello world' })).toHaveLength(2)

  const html = renderCaptions('scene-1', cues, 0, 30, ['retak', 'mikro'])
  expect(html).toContain('data-word-from=')
  expect(html).toContain('data-word-to=')
  expect(html).toContain('class="is-emphasis">retak</span>')
  expect(html).toContain('class="is-emphasis">mikro.</span>')
  expect(stageStyle).toContain(
    '[data-layout="portrait"] .motion-caption { inset-inline: 10%; bottom: 22%;'
  )
})

it('manages topic-queue.json priority dequeue, status updates, and aggregates per-video metrics', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'orca-queue-metrics-'))
  tempDirs.push(dir)
  const queuePath = join(dir, 'topic-queue.json')

  const added = await enqueueUnusedPassingTopics(
    queuePath,
    [
      {
        id: 'c1',
        title: 'Already Used Topic',
        coreConcept: 'used',
        scores: {
          curiosity: 9,
          visualizable: 9,
          analogy: 9,
          novelty: 9,
          verifiable: 9,
          clarity: 9
        },
        total: 90,
        duplicateOf: null
      },
      {
        id: 'c2',
        title: 'Why Ice Floats',
        coreConcept: 'hexagonal lattice lowers density',
        domain: 'physics',
        scores: {
          curiosity: 8,
          visualizable: 9,
          analogy: 8,
          novelty: 8,
          verifiable: 9,
          clarity: 9
        },
        total: 84,
        duplicateOf: null
      },
      {
        id: 'c3',
        title: 'Why Popcorn Pops',
        coreConcept: 'trapped steam bursts hull',
        domain: 'physics',
        scores: {
          curiosity: 9,
          visualizable: 9,
          analogy: 9,
          novelty: 8,
          verifiable: 9,
          clarity: 9
        },
        total: 88,
        duplicateOf: null
      }
    ],
    new Set(['c1'])
  )
  expect(added).toBe(2)

  const popped = await popNextQueuedTopic(queuePath)
  expect(popped?.title).toBe('Why Popcorn Pops')
  await markQueuedTopicStatus(queuePath, popped!.id, 'done', dir)
  const after = await loadTopicQueue(queuePath)
  expect(after.items.find((item) => item.id === popped!.id)?.status).toBe('done')

  // Metrics summary aggregation
  await mkdir(join(dir, 'stages'), { recursive: true })
  await mkdir(join(dir, 'metrics'), { recursive: true })
  await mkdir(join(dir, 'assets', 'audio', 'stems'), { recursive: true })
  await writeFile(
    join(dir, 'stages', 'stage-manifest.json'),
    JSON.stringify({
      schemaVersion: 1,
      updatedAt: Date.now(),
      stages: {
        generate_research: {
          stage: 'generate_research',
          file: '01-research.json',
          inputHash: 'a'.repeat(64),
          schemaVersion: 1,
          status: 'ok',
          updatedAt: Date.now(),
          durationMs: 1200
        },
        generate_narration: {
          stage: 'generate_narration',
          file: '06-narration.json',
          inputHash: 'b'.repeat(64),
          schemaVersion: 1,
          status: 'ok',
          updatedAt: Date.now(),
          durationMs: 2300
        }
      }
    })
  )
  await writeFile(
    join(dir, 'stages', '06-narration.json'),
    JSON.stringify({
      schemaVersion: 1,
      stage: 'generate_narration',
      inputHash: 'b'.repeat(64),
      savedAt: Date.now(),
      data: [
        { narrationProvider: 'gemini', narrationCached: false },
        { narrationProvider: 'edge', narrationCached: true }
      ]
    })
  )
  await writeFile(
    join(dir, 'metrics', 'llm-calls.jsonl'),
    `${[
      JSON.stringify({ role: 'director', outcome: 'retry', inputTokens: 0, outputTokens: 0 }),
      JSON.stringify({ role: 'director', outcome: 'ok', inputTokens: 500, outputTokens: 200 })
    ].join('\n')}\n`
  )
  await writeFile(
    join(dir, 'metrics', 'qa-findings.jsonl'),
    `${JSON.stringify({ attempt: 0, status: 'passed', qaScore: 8.75, findings: [] })}\n`
  )
  await writeFile(
    join(dir, 'assets', 'audio', 'stems', 'mix-manifest.json'),
    JSON.stringify({
      schemaVersion: 1,
      mood: 'curious',
      targetLufs: -14,
      stems: { narration: 'assets/audio/stems/narration.wav' },
      sfxCount: 1,
      loudness: { integratedLufs: -14.1, truePeakDbtp: -1.7, loudnessRangeLu: 5 }
    })
  )

  const summary = await summarizeVideoProjectMetrics(dir)
  expect(summary).toMatchObject({
    totalStageDurationMs: 3500,
    llmCalls: 2,
    llmRetries: 1,
    llmInputTokens: 500,
    llmOutputTokens: 200,
    ttsRequests: 2,
    ttsCacheHits: 1,
    ttsProvidersUsed: ['gemini', 'edge'],
    qaScore: 8.75,
    qaRounds: 1,
    loudnessLufs: -14.1
  })
  expect(await readFile(queuePath, 'utf8')).toContain('Why Popcorn Pops')
})
