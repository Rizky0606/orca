import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import * as z from 'zod'
import type { VideoStudioProject } from '../../../shared/video-studio/video-studio-project'
import { createVideoStudioHostServices } from '../video-studio-host-services'
import type { GeneratedShot } from './generate-producer-narration'
import { scoreResearchSourceQuality } from './motion3d-claim-ledger'
import { researchMotion3dIdea } from './motion3d-idea-research'
import { installStagedMotion3dProject } from './motion3d-project-staging'
import {
  computeStageInputHash,
  createStageCheckpointStore,
  readStageManifest,
  summarizeStageManifest
} from './motion3d-stage-checkpoints'
import { groupShotIndicesByWorldContinuity, StageCheckpointSchemas } from './motion3d-stage-runner'

const tempDirs: string[] = []

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

it('skips stages with matching hash, invalidates downstream on resumeFromStage, and handles legacy projects', async () => {
  const legacyDir = await mkdtemp(join(tmpdir(), 'orca-legacy-proj-'))
  tempDirs.push(legacyDir)
  expect(await readStageManifest(legacyDir)).toBeNull()

  const projectDir = await mkdtemp(join(tmpdir(), 'orca-stage-ckpt-'))
  tempDirs.push(projectDir)
  const schema = z.strictObject({ value: z.string() })

  const store1 = await createStageCheckpointStore(projectDir)
  const researchHash = computeStageInputHash({ topic: 'fatigue' })
  const ideaHash = computeStageInputHash({ research: 'fatigue-v1' })
  await store1.saveSuccess('generate_research', researchHash, { value: 'research-ok' }, 42)
  await store1.saveSuccess('generate_idea', ideaHash, { value: 'idea-ok' }, 55)

  // Resume with identical inputs reuses both stages.
  const store2 = await createStageCheckpointStore(projectDir)
  expect(await store2.readReusable('generate_research', researchHash, schema)).toEqual({
    value: 'research-ok'
  })
  expect(await store2.readReusable('generate_idea', ideaHash, schema)).toEqual({
    value: 'idea-ok'
  })

  // Resume from generate_idea keeps generate_research but invalidates generate_idea.
  const store3 = await createStageCheckpointStore(projectDir, 'generate_idea')
  expect(await store3.readReusable('generate_research', researchHash, schema)).toEqual({
    value: 'research-ok'
  })
  expect(await store3.readReusable('generate_idea', ideaHash, schema)).toBeNull()

  const summary = summarizeStageManifest(await readStageManifest(projectDir))
  expect(summary?.find((item) => item.stage === 'generate_research')?.status).toBe('ok')
  expect(summary?.find((item) => item.stage === 'generate_idea')?.status).toBe('invalidated')
})

it('groups consecutive shots sharing assets into sequential chains and separates disjoint worlds', () => {
  const mkShot = (assetIds: string[], chart?: GeneratedShot['chart']): GeneratedShot => ({
    heading: 'H',
    narration: 'N',
    action: 'A',
    assetIds,
    evidence: [1],
    transitionIn: 'cut',
    durationSeconds: 3,
    audioSeconds: 2.5,
    ...(chart ? { chart } : {})
  })
  const chains = groupShotIndicesByWorldContinuity([
    mkShot(['clip']),
    mkShot(['clip', 'table']),
    mkShot(['battery']),
    mkShot([], {
      unit: 'W',
      values: [
        { label: 'A', value: 1 },
        { label: 'B', value: 2 }
      ],
      source: 1
    }),
    mkShot(['battery'])
  ])
  expect(chains).toEqual([[0, 1], [2], [3], [4]])
})

it('upgrades legacy asset checkpoints and validates hybrid code/json motion checkpoints', () => {
  const legacyAssets = StageCheckpointSchemas.assets.parse([
    {
      id: 'cup',
      label: 'Coffee Cup',
      components: [
        { id: 'body', shape: 'cylinder', size: [0.5, 0.8, 0.5], material: { color: '#ffffff' } }
      ]
    }
  ])
  expect(legacyAssets).toEqual([
    {
      mode: 'json-fallback',
      asset: {
        id: 'cup',
        label: 'Coffee Cup',
        components: [
          { id: 'body', shape: 'cylinder', size: [0.5, 0.8, 0.5], material: { color: '#ffffff' } }
        ]
      }
    }
  ])

  const motionEntries = StageCheckpointSchemas.motion.parse([
    {
      sceneIndex: 0,
      visualMode: 'code',
      sceneCode: {
        code: 'const root = new THREE.Group(); return { root, update() {} };',
        hud: { overlayStyle: 'lab-hud', eyebrow: 'FENOMENA' },
        beats: [{ at: 0.5, action: 'Reveal' }]
      }
    },
    {
      sceneIndex: 1,
      visualMode: 'json-fallback',
      fallbackAssets: [
        {
          id: 'cup',
          label: 'Coffee Cup',
          components: [
            { id: 'body', shape: 'cylinder', size: [0.5, 0.8, 0.5], material: { color: '#ffffff' } }
          ]
        }
      ]
    }
  ])
  expect(motionEntries[0]?.visualMode).toBe('code')
  expect(motionEntries[1]?.fallbackAssets?.[0]?.id).toBe('cup')
})

it('scores source quality by domain authority and retries alternative search queries with claim ledger', async () => {
  expect(
    scoreResearchSourceQuality({
      url: 'https://www.nasa.gov/mission',
      verificationStatus: 'verified'
    }).qualityTier
  ).toBe('high')
  expect(
    scoreResearchSourceQuality({
      url: 'https://medium.com/some-blog',
      verificationStatus: 'unverified'
    }).qualityTier
  ).toBe('low')

  const seenQueries: string[] = []
  let requestIndex = 0
  const result = await researchMotion3dIdea(
    'proj-1',
    { mode: 'manual', text: 'Why paperclips snap when bent repeatedly' },
    async (role) => {
      requestIndex += 1
      if (role === 'idea-scorer') {
        return JSON.stringify({
          scored: [
            {
              id: 'manual-1',
              scores: {
                curiosity: 8,
                visualizable: 9,
                analogy: 9,
                novelty: 8,
                verifiable: 9,
                clarity: 9
              },
              reason: 'Strong physical analogy with clear cyclic fatigue evidence.',
              duplicateOf: null
            }
          ]
        })
      }
      if (requestIndex === 1) {
        return JSON.stringify({
          title: 'Metal Fatigue in Paperclips',
          coreConcept: 'Repeated bending creates micro-cracks until fracture',
          query: 'obscure empty query'
        })
      }
      if (seenQueries.length === 1) {
        return JSON.stringify({ queries: ['metal fatigue cyclic bending wikipedia'] })
      }
      return JSON.stringify({
        claims: [
          {
            id: 'c1',
            claim: 'Cyclic loading causes progressive structural damage.',
            sourceId: 1,
            quote: 'Fatigue is the initiation and propagation of cracks under cyclic loading.',
            status: 'didukung'
          }
        ]
      })
    },
    new AbortController().signal,
    {
      searchRunner: async (input) => {
        seenQueries.push(input.query)
        if (input.query === 'obscure empty query') {
          return {
            query: input.query,
            providerUsed: 'duckduckgo',
            fallbackUsed: false,
            warnings: [],
            sources: []
          }
        }
        return {
          query: input.query,
          providerUsed: 'duckduckgo',
          fallbackUsed: false,
          warnings: [],
          sources: [
            {
              id: 's1',
              sessionId: input.sessionId,
              query: input.query,
              url: 'https://en.wikipedia.org/wiki/Fatigue_(material)',
              title: 'Fatigue (material)',
              domain: 'en.wikipedia.org',
              snippet: 'Fatigue is the initiation and propagation of cracks under cyclic loading.',
              extractedText:
                'Fatigue is the initiation and propagation of cracks under cyclic loading.',
              provider: 'duckduckgo',
              origin: 'web-search',
              fetchedAt: 1_700_000_000_000
            }
          ]
        }
      }
    }
  )

  expect(seenQueries).toEqual(['obscure empty query', 'metal fatigue cyclic bending wikipedia'])
  expect(result.sources[0]?.qualityTier).toBe('high')
  expect(result.claims?.[0]).toMatchObject({ id: 'c1', sourceId: 1, status: 'didukung' })
})

it('installs staged output over runtime-only dirs (stages, metrics, .orca) while rejecting existing user files', async () => {
  const root = await mkdtemp(join(tmpdir(), 'orca-stage-install-'))
  tempDirs.push(root)
  const services = createVideoStudioHostServices(root)
  const project: VideoStudioProject = {
    id: 'proj-fresh',
    title: 'Fresh Auto Video',
    prompt: '',
    aspectRatio: '9:16',
    durationSeconds: 30,
    workflowStage: 'production',
    engine: 'hyperframes',
    fps: 30,
    renders: [],
    createdAt: 1000,
    updatedAt: 1000
  }
  try {
    const projectDir = join(root, 'projects', 'proj-fresh')
    const stagedDir = join(root, 'projects', '.motion3d-staged')
    await mkdir(join(projectDir, 'stages'), { recursive: true })
    await mkdir(join(projectDir, 'metrics'), { recursive: true })
    await mkdir(join(projectDir, '.orca', 'tts-cache'), { recursive: true })
    await writeFile(join(projectDir, 'metrics', 'llm-calls.jsonl'), '{"role":"analogy"}\n')
    await writeFile(join(projectDir, '.orca', 'tts-cache', 'clip.mp3'), 'cached-audio')

    await mkdir(join(stagedDir, 'stages'), { recursive: true })
    await writeFile(join(stagedDir, 'index.html'), '<html>staged</html>')
    await writeFile(join(stagedDir, 'stages', 'stage-manifest.json'), '{}')

    await installStagedMotion3dProject({
      staged: stagedDir,
      projectDir,
      project,
      research: null,
      resumed: false,
      generatedFiles: ['index.html'],
      trustStore: services.trustStore,
      locks: services.locks,
      tx: services.tx,
      signal: new AbortController().signal
    })

    expect(await readFile(join(projectDir, 'index.html'), 'utf8')).toBe('<html>staged</html>')
    expect(await readFile(join(projectDir, 'metrics', 'llm-calls.jsonl'), 'utf8')).toBe(
      '{"role":"analogy"}\n'
    )
    expect(await readFile(join(projectDir, '.orca', 'tts-cache', 'clip.mp3'), 'utf8')).toBe(
      'cached-audio'
    )

    const customDir = join(root, 'projects', 'proj-custom')
    await mkdir(customDir, { recursive: true })
    await writeFile(join(customDir, 'index.html'), '<html>custom</html>')
    await expect(
      installStagedMotion3dProject({
        staged: stagedDir,
        projectDir: customDir,
        project,
        research: null,
        resumed: false,
        generatedFiles: ['index.html'],
        trustStore: services.trustStore,
        locks: services.locks,
        tx: services.tx,
        signal: new AbortController().signal
      })
    ).rejects.toThrow('video_studio_auto_3d_existing_files')
  } finally {
    await services.watcher.dispose()
    services.trustStore.close()
  }
})
