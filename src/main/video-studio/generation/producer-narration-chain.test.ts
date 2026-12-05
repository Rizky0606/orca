import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import type { VideoEngineProcessDeps } from '../engines/video-render-engine'
import {
  generateProducerNarration,
  resolveProducerVoice,
  type NarrationShotLogEntry
} from './generate-producer-narration'
import { GeminiDailyQuotaTracker, ProducerTtsConfigSchema } from './producer-narration-cache'
import type { NarrationProvider } from './producer-narration-chain'
import type { ProducerScript } from './video-producer-planning'

const tempDirs: string[] = []

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

const stubDeps = {} as VideoEngineProcessDeps

const samplePlan: ProducerScript = {
  title: 'Paperclip Fatigue',
  idea: 'Repeated bending breaks metal faster than one pull.',
  language: 'id',
  shots: [
    {
      heading: 'Hook',
      narration: 'Kabel charger tidak putus karena satu tarikan.',
      action: 'Bend cable once',
      assetIds: ['cable'],
      evidence: [1],
      transitionIn: 'cut'
    },
    {
      heading: 'Mechanism',
      narration: 'Tekukan kecil yang berulang menumpuk retak mikro.',
      action: 'Bend clip repeatedly',
      assetIds: ['clip'],
      evidence: [1],
      transitionIn: 'fade'
    },
    {
      heading: 'Payoff',
      narration: 'Akhirnya serat tembaga putus satu per satu.',
      action: 'Snap clip',
      assetIds: ['clip'],
      evidence: [1],
      transitionIn: 'cut'
    }
  ]
}

async function writeDummyAudio(dir: string, rel: string) {
  const full = join(dir, rel)
  await mkdir(dirname(full), { recursive: true })
  await writeFile(full, Buffer.from('RIFF0000WAVEfmt ', 'ascii'))
}

it('falls back from Gemini quota 429 to Edge, tracks daily quota, and serves repeated text from cache', async () => {
  const workDir = await mkdtemp(join(tmpdir(), 'orca-tts-chain-'))
  const cacheDir = join(workDir, 'cache')
  const quotaPath = join(cacheDir, 'gemini-quota.json')
  tempDirs.push(workDir)

  const quotaTracker = new GeminiDailyQuotaTracker(quotaPath, 1)
  let geminiCalls = 0
  let edgeCalls = 0

  const providersOverride: Record<'gemini' | 'edge' | 'kokoro', NarrationProvider> = {
    gemini: {
      id: 'gemini',
      probe: async () => ({ available: true }),
      supportsLanguage: () => true,
      cacheParams: () => ({ voice: 'Charon' }),
      synthesize: async () => {
        geminiCalls += 1
        await quotaTracker.recordQuotaExceeded()
        throw new Error('video_studio_gemini_quota')
      }
    },
    edge: {
      id: 'edge',
      probe: async () => ({ available: true }),
      supportsLanguage: () => true,
      cacheParams: () => ({ voice: 'id-ID-GadisNeural' }),
      synthesize: async (text, opts) => {
        edgeCalls += 1
        const rel = `assets/audio/scene-${opts.sceneIndex + 1}.mp3`
        await writeDummyAudio(opts.directory, rel)
        return {
          provider: 'edge',
          audioRelativePath: rel,
          audioExtension: 'mp3',
          audioSeconds: 2.5,
          cues: [{ start: 0, end: 2.5, text }],
          cached: false
        }
      }
    },
    kokoro: {
      id: 'kokoro',
      probe: async () => ({ available: false, reason: 'not_installed' }),
      supportsLanguage: () => false,
      cacheParams: () => ({ voice: 'af_heart' }),
      synthesize: async () => {
        throw new Error('should_not_run')
      }
    }
  }

  const voice = await resolveProducerVoice(
    stubDeps,
    { provider: 'gemini', voice: 'Charon' },
    {
      cacheDir,
      quotaTracker,
      configOverride: ProducerTtsConfigSchema.parse({ chain: ['gemini', 'edge', 'kokoro'] }),
      providersOverride
    }
  )

  const run1Dir = join(workDir, 'run1')
  const logs1: NarrationShotLogEntry[] = []
  const shots1 = await generateProducerNarration({
    directory: run1Dir,
    plan: samplePlan,
    fps: 30,
    voice,
    ffmpeg: 'ffmpeg',
    deps: stubDeps,
    signal: new AbortController().signal,
    onShotSynthesized: (entry) => logs1.push(entry)
  })

  expect(shots1).toHaveLength(3)
  expect(shots1.every((shot) => shot.narrationProvider === 'edge')).toBe(true)
  expect(edgeCalls).toBe(3)
  expect(await quotaTracker.isExhausted()).toBe(true)
  expect(logs1[0]?.fallbackFrom?.[0]).toEqual({
    provider: 'gemini',
    reason: 'video_studio_gemini_quota'
  })

  // Second run with the same cache skips Gemini at probe (quota exhausted) and hits Edge audio cache!
  const voice2 = await resolveProducerVoice(
    stubDeps,
    { provider: 'gemini', voice: 'Charon' },
    {
      cacheDir,
      quotaTracker,
      configOverride: ProducerTtsConfigSchema.parse({ chain: ['gemini', 'edge', 'kokoro'] }),
      providersOverride: {
        ...providersOverride,
        gemini: {
          ...providersOverride.gemini,
          probe: async () => ({
            available: !(await quotaTracker.isExhausted()),
            reason: 'video_studio_gemini_quota'
          })
        }
      }
    }
  )
  expect(voice2.provider).toBe('edge')

  const run2Dir = join(workDir, 'run2')
  const shots2 = await generateProducerNarration({
    directory: run2Dir,
    plan: samplePlan,
    fps: 30,
    voice: voice2,
    ffmpeg: 'ffmpeg',
    deps: stubDeps,
    signal: new AbortController().signal
  })
  expect(shots2.every((shot) => shot.narrationCached === true)).toBe(true)
  expect(edgeCalls).toBe(3)
  expect(geminiCalls).toBe(3)
})

it('routes only hook and payoff shots to Gemini when selectiveMode is hook-and-payoff', async () => {
  const workDir = await mkdtemp(join(tmpdir(), 'orca-tts-selective-'))
  tempDirs.push(workDir)

  const providersOverride: Record<'gemini' | 'edge', NarrationProvider> = {
    gemini: {
      id: 'gemini',
      probe: async () => ({ available: true }),
      supportsLanguage: () => true,
      cacheParams: () => ({ voice: 'Charon' }),
      synthesize: async (text, opts) => {
        const rel = `assets/audio/scene-${opts.sceneIndex + 1}.wav`
        await writeDummyAudio(opts.directory, rel)
        return {
          provider: 'gemini',
          audioRelativePath: rel,
          audioExtension: 'wav',
          audioSeconds: 2,
          cues: [{ start: 0, end: 2, text }],
          cached: false
        }
      }
    },
    edge: {
      id: 'edge',
      probe: async () => ({ available: true }),
      supportsLanguage: () => true,
      cacheParams: () => ({ voice: 'id-ID-GadisNeural' }),
      synthesize: async (text, opts) => {
        const rel = `assets/audio/scene-${opts.sceneIndex + 1}.mp3`
        await writeDummyAudio(opts.directory, rel)
        return {
          provider: 'edge',
          audioRelativePath: rel,
          audioExtension: 'mp3',
          audioSeconds: 2,
          cues: [{ start: 0, end: 2, text }],
          cached: false
        }
      }
    }
  }

  const voice = await resolveProducerVoice(
    stubDeps,
    { provider: 'gemini', voice: 'Charon' },
    {
      configOverride: ProducerTtsConfigSchema.parse({
        chain: ['gemini', 'edge'],
        gemini: { selectiveMode: 'hook-and-payoff' }
      }),
      providersOverride
    }
  )

  const shots = await generateProducerNarration({
    directory: workDir,
    plan: samplePlan,
    fps: 30,
    voice,
    ffmpeg: 'ffmpeg',
    deps: stubDeps,
    signal: new AbortController().signal
  })
  expect(shots.map((shot) => shot.narrationProvider)).toEqual(['gemini', 'edge', 'gemini'])
})
