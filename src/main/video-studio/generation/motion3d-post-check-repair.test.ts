import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { VideoStudioProject } from '../../../shared/video-studio/video-studio-project'
import { computeProjectInputFingerprint } from '../engines/project-input-fingerprint'
import type {
  VideoEngineProcessDeps,
  VideoRenderEngineAdapter
} from '../engines/video-render-engine'
import { scaffoldHyperFramesComposition } from '../video-studio-hyperframes-template'
import { createVideoStudioHostServices } from '../video-studio-host-services'
import type { GeneratedShot } from './generate-producer-narration'
import type { GeneratedCodeAsset, GeneratedMotionAsset } from './motion3d-asset-coder'
import type { GeneratedSceneMotion, GeneratedVideoAsset } from './motion3d-assets'
import { runCheckWithTargetedRepair } from './motion3d-post-check-repair'
import { writeMotion3dProductionComposition } from './motion3d-production-composition'
import { GeneratedSceneCodeSchema, type GeneratedSceneCode } from './motion3d-scene-coder'
import { splitMotionAssets, writeAllStagedAssets } from './motion3d-staged-assets'
import { applyGeneratedMotionRevision } from './revise-generated-motion'
import type { ProducerScript, VideoProducerRequest } from './video-producer-planning'

const tempDirs: string[] = []

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

function makeProject(id: string, durationSeconds = 8): VideoStudioProject {
  return {
    id,
    title: 'Post-Check Repair Test',
    prompt: 'Explain stability',
    aspectRatio: '9:16',
    durationSeconds,
    workflowStage: 'production',
    engine: 'hyperframes',
    fps: 30,
    renders: [],
    createdAt: 1000,
    updatedAt: 1000
  }
}

function makeDeps(): VideoEngineProcessDeps {
  return {
    hydrateShellPath: async () => {},
    resolveCommand: async () => null,
    allocateLoopbackPort: async () => 0,
    runProcess: async () => ({ code: 0, signal: null, stdout: '', stderr: '', timedOut: false }),
    runProcessStreaming: async () => ({
      code: 0,
      signal: null,
      stdout: '',
      stderr: '',
      timedOut: false
    }),
    spawnPreviewStream: () => ({ stop: async () => {}, exited: Promise.resolve(0) }),
    statFile: async () => null,
    removeFile: async () => {}
  }
}

function makeCheckAdapter(
  onCheck: (dir: string, attempt: number) => Promise<string | null>
): VideoRenderEngineAdapter {
  let attempt = 0
  return {
    id: 'hyperframes',
    probeEnvironment: vi.fn(),
    scaffoldProject: vi.fn(),
    checkProject: vi.fn<VideoRenderEngineAdapter['checkProject']>(async (dir) => {
      attempt += 1
      const blockingReason = await onCheck(dir, attempt)
      const { inputFingerprint } = await computeProjectInputFingerprint(dir)
      if (blockingReason) {
        return {
          passed: false,
          errors: [{ severity: 'error', code: 'browser_error', message: blockingReason }],
          warnings: [],
          summary: blockingReason,
          checkedAt: 1_700_000_000_000,
          status: 'failed',
          engine: 'hyperframes',
          inputFingerprint,
          findings: [],
          skippedChecks: [],
          sectionStatuses: {},
          productionGate: { allowed: false, blockingReasons: [blockingReason] }
        }
      }
      return {
        passed: true,
        errors: [],
        warnings: [],
        summary: 'ok',
        checkedAt: 1_700_000_000_000,
        status: 'passed',
        engine: 'hyperframes',
        inputFingerprint,
        findings: [],
        skippedChecks: [],
        sectionStatuses: {},
        productionGate: { allowed: true, blockingReasons: [] }
      }
    }),
    startPreview: vi.fn(),
    renderProject: vi.fn()
  }
}

function makeCodeAsset(id: string, body?: string): GeneratedCodeAsset {
  return {
    mode: 'code',
    id,
    label: id,
    parts: ['main'],
    code:
      body ??
      'const root = new THREE.Group(); const main = kit.roundedBlock(1, 1, 1, 0.1, kit.mat("#38bdf8")); root.add(main); return { root, parts: { main } };'
  }
}

function makeSceneCode(tag: string): GeneratedSceneCode {
  return GeneratedSceneCodeSchema.parse({
    code: `const root = new THREE.Group(); const marker = "${tag}"; root.add(kit.roundedBlock(1, 1, 1, 0.1)); return { root, anchors: {}, update(localSeconds, progress, camera) { camera.position.set(0, 2, 6); } };`,
    hud: { overlayStyle: 'lab-hud', eyebrow: 'FENOMENA' },
    beats: [{ at: 0.5, action: `Animate ${tag}` }]
  })
}

function makeCodeShot(heading: string, assetIds: string[], tag: string): GeneratedShot {
  return {
    heading,
    narration: `${heading} narration.`,
    action: `${heading} action.`,
    assetIds,
    evidence: [1],
    transitionIn: 'cut',
    visualMode: 'code',
    sceneCode: makeSceneCode(tag),
    durationSeconds: 4,
    audioSeconds: 3.5
  }
}

const jsonCupAsset: GeneratedVideoAsset = {
  id: 'cup',
  label: 'Test Cup',
  components: [
    {
      id: 'body',
      shape: 'cylinder',
      size: [0.6, 0.8, 0.6],
      material: { color: '#38bdf8', preset: 'metal' }
    }
  ]
}

const validCupMotion: GeneratedSceneMotion = {
  assets: [{ assetId: 'cup' }],
  camera: { position: [0, 2, 6], target: [0, 0, 0] },
  tracks: [
    {
      target: { assetId: 'cup', componentId: 'body' },
      property: 'rotation',
      axis: 'y',
      keyframes: [
        { at: 0, value: 0 },
        { at: 1, value: 3.14 }
      ]
    }
  ],
  beats: [{ at: 0.5, action: 'Cup rotates smoothly' }]
}

describe('runCheckWithTargetedRepair & applyGeneratedMotionRevision', () => {
  it('Case A: repairs only the implicated code asset when checkProject throws asset:<id>:', async () => {
    const staged = await mkdtemp(join(tmpdir(), 'orca-repair-asset-'))
    tempDirs.push(staged)
    const project = makeProject('repair-asset', 4)
    const deps = makeDeps()
    const signal = new AbortController().signal
    const workingAssets: GeneratedMotionAsset[] = [makeCodeAsset('bike'), makeCodeAsset('lamp')]
    const workingFallbackAssets: GeneratedVideoAsset[] = []
    const shots: GeneratedShot[] = [makeCodeShot('Rolling bike', ['bike'], 'scene1-init')]
    const plan: ProducerScript = {
      title: project.title,
      idea: project.prompt,
      language: 'en',
      shots
    }

    await scaffoldHyperFramesComposition(staged, project)
    const { codeAssets, jsonAssets, codeAssetIds } = splitMotionAssets(workingAssets)
    const initialAssetFiles = await writeAllStagedAssets(staged, codeAssets, jsonAssets)
    const initialCompositionFiles = await writeMotion3dProductionComposition({
      project,
      shots,
      codeAssetIds,
      language: plan.language,
      idea: plan.idea,
      staged,
      deps,
      signal
    })

    const repairedCode =
      'const root = new THREE.Group(); const main = kit.ring(0.5, 0.08, kit.mat("#f97316")); root.add(main); return { root, parts: { main } };'
    const llmCalls: string[] = []
    const request: VideoProducerRequest = async (_role, prompt) => {
      llmCalls.push(prompt)
      return JSON.stringify({ id: 'bike', label: 'bike', parts: ['main'], code: repairedCode })
    }
    const adapter = makeCheckAdapter(async (dir, attempt) => {
      if (attempt === 1) {
        return 'asset:bike: empty Box3'
      }
      const bikeJs = await readFile(join(dir, 'assets', 'models', 'bike.js'), 'utf8')
      expect(bikeJs).toContain('kit.ring(0.5, 0.08')
      return null
    })

    const res = await runCheckWithTargetedRepair({
      staged,
      project,
      plan,
      shots,
      workingAssets,
      workingFallbackAssets,
      initialAssetFiles,
      initialCompositionFiles,
      request,
      research: null,
      adapter,
      deps,
      signal
    })

    expect(res.verified.check.passed).toBe(true)
    expect(llmCalls).toHaveLength(1)
    expect(llmCalls[0]).toContain('"id":"bike"')
    expect(llmCalls[0]).toContain('empty Box3')
    expect((workingAssets[0] as GeneratedCodeAsset).code).toBe(repairedCode)
    expect((workingAssets[1] as GeneratedCodeAsset).code).not.toBe(repairedCode)
  })

  it('Case B: runs 2 targeted scene-1 repairs then falls back ONLY scene-1 to json-fallback while keeping scene-2 in code mode', async () => {
    const staged = await mkdtemp(join(tmpdir(), 'orca-repair-fallback-'))
    tempDirs.push(staged)
    const project = makeProject('repair-fallback', 8)
    const deps = makeDeps()
    const signal = new AbortController().signal
    const workingAssets: GeneratedMotionAsset[] = [makeCodeAsset('bike'), makeCodeAsset('ramp')]
    const workingFallbackAssets: GeneratedVideoAsset[] = []
    const shots: GeneratedShot[] = [
      makeCodeShot('Bike rolls', ['bike'], 'scene1-v0'),
      makeCodeShot('Ramp view', ['ramp'], 'scene2-v0')
    ]
    const plan: ProducerScript = {
      title: project.title,
      idea: project.prompt,
      language: 'en',
      shots
    }

    await scaffoldHyperFramesComposition(staged, project)
    const { codeAssets, jsonAssets, codeAssetIds } = splitMotionAssets(workingAssets)
    const initialAssetFiles = await writeAllStagedAssets(staged, codeAssets, jsonAssets)
    const initialCompositionFiles = await writeMotion3dProductionComposition({
      project,
      shots,
      codeAssetIds,
      language: plan.language,
      idea: plan.idea,
      staged,
      deps,
      signal
    })

    let sceneRepairCalls = 0
    let assetFallbackCalls = 0
    let jsonAnimateCalls = 0
    const request: VideoProducerRequest = async (role, prompt) => {
      if (role === 'revision') {
        sceneRepairCalls += 1
        return JSON.stringify(makeSceneCode(`scene1-repair-${sceneRepairCalls}`))
      }
      if (role === 'asset-artist') {
        assetFallbackCalls += 1
        expect(prompt).toContain('"requestedIds":["bike"]')
        return JSON.stringify([{ ...jsonCupAsset, id: 'bike', label: 'Fallback Bike' }])
      }
      if (role === 'animator') {
        jsonAnimateCalls += 1
        return JSON.stringify({
          ...validCupMotion,
          assets: [{ assetId: 'bike' }],
          tracks: [
            {
              target: { assetId: 'bike', componentId: 'body' },
              property: 'rotation',
              axis: 'y',
              keyframes: [
                { at: 0, value: 0 },
                { at: 1, value: 2.5 }
              ]
            }
          ]
        })
      }
      throw new Error(`Unexpected role: ${role}`)
    }

    const adapter = makeCheckAdapter(async (dir, attempt) => {
      if (attempt <= 3) {
        return 'scene-1: ReferenceError: wheel is not defined'
      }
      expect(await stat(join(dir, 'scenes', 'scene-1.js')).catch(() => null)).toBeNull()
      expect(await readFile(join(dir, 'scenes', 'scene-2.js'), 'utf8')).toContain('scene2-v0')
      expect(await readFile(join(dir, 'assets', 'generated', 'bike.json'), 'utf8')).toContain(
        'Fallback Bike'
      )
      return null
    })

    const res = await runCheckWithTargetedRepair({
      staged,
      project,
      plan,
      shots,
      workingAssets,
      workingFallbackAssets,
      initialAssetFiles,
      initialCompositionFiles,
      request,
      research: null,
      adapter,
      deps,
      signal
    })

    expect(res.verified.check.passed).toBe(true)
    expect(sceneRepairCalls).toBe(2)
    expect(assetFallbackCalls).toBe(1)
    expect(jsonAnimateCalls).toBe(1)
    expect(shots[0]!.visualMode).toBe('json-fallback')
    expect(shots[0]!.sceneCode).toBeUndefined()
    expect(shots[0]!.motion).toBeDefined()
    expect(shots[1]!.visualMode).toBe('code')
    expect(shots[1]!.sceneCode?.code).toContain('scene2-v0')
    expect(res.assetFiles).toContain('assets/generated/bike.json')
    expect(res.compositionFiles).toContain('scenes/scene-2.js')
    expect(res.compositionFiles).not.toContain('scenes/scene-1.js')
  })

  it('Case D: falls back an asset to json-fallback after 2 failed post-check repairs, removes stale model module, and updates stage.js', async () => {
    const staged = await mkdtemp(join(tmpdir(), 'orca-repair-asset-fallback-'))
    tempDirs.push(staged)
    const project = makeProject('repair-asset-fallback', 4)
    const deps = makeDeps()
    const signal = new AbortController().signal
    const workingAssets: GeneratedMotionAsset[] = [makeCodeAsset('bike'), makeCodeAsset('lamp')]
    const workingFallbackAssets: GeneratedVideoAsset[] = []
    const shots: GeneratedShot[] = [makeCodeShot('Rolling bike', ['bike', 'lamp'], 'scene1-v0')]
    const plan: ProducerScript = {
      title: project.title,
      idea: project.prompt,
      language: 'en',
      shots
    }

    await scaffoldHyperFramesComposition(staged, project)
    const { codeAssets, jsonAssets, codeAssetIds } = splitMotionAssets(workingAssets)
    const initialAssetFiles = await writeAllStagedAssets(staged, codeAssets, jsonAssets)
    const initialCompositionFiles = await writeMotion3dProductionComposition({
      project,
      shots,
      codeAssetIds,
      language: plan.language,
      idea: plan.idea,
      staged,
      deps,
      signal
    })

    expect(await readFile(join(staged, 'stage.js'), 'utf8')).toContain('./assets/models/bike.js')

    let revisionCalls = 0
    let fallbackCalls = 0
    const request: VideoProducerRequest = async (role, prompt) => {
      if (role === 'revision') {
        revisionCalls += 1
        return JSON.stringify({
          id: 'bike',
          label: 'bike',
          parts: ['main'],
          code: `const root = new THREE.Group(); const main = kit.ring(0.${revisionCalls + 3}, 0.08, kit.mat("#f97316")); root.add(main); return { root, parts: { main } };`
        })
      }
      if (role === 'asset-artist') {
        fallbackCalls += 1
        expect(prompt).toContain('"requestedIds":["bike"]')
        return JSON.stringify([{ ...jsonCupAsset, id: 'bike', label: 'Fallback Bike' }])
      }
      throw new Error(`Unexpected role: ${role}`)
    }

    const adapter = makeCheckAdapter(async (dir, attempt) => {
      if (attempt <= 3) {
        return 'asset:bike: empty Box3'
      }
      expect(await stat(join(dir, 'assets', 'models', 'bike.js')).catch(() => null)).toBeNull()
      expect(await readFile(join(dir, 'assets', 'models', 'lamp.js'), 'utf8')).toContain(
        'kit.roundedBlock'
      )
      expect(await readFile(join(dir, 'assets', 'generated', 'bike.json'), 'utf8')).toContain(
        'Fallback Bike'
      )
      const stageJs = await readFile(join(dir, 'stage.js'), 'utf8')
      expect(stageJs).not.toContain('./assets/models/bike.js')
      expect(stageJs).toContain('./assets/models/lamp.js')
      expect(stageJs).toContain('assets/generated/bike.json')
      return null
    })

    const res = await runCheckWithTargetedRepair({
      staged,
      project,
      plan,
      shots,
      workingAssets,
      workingFallbackAssets,
      initialAssetFiles,
      initialCompositionFiles,
      request,
      research: null,
      adapter,
      deps,
      signal
    })

    expect(res.verified.check.passed).toBe(true)
    expect(revisionCalls).toBe(2)
    expect(fallbackCalls).toBe(1)
    expect(workingAssets[0]!.mode).toBe('json-fallback')
    expect(workingAssets[1]!.mode).toBe('code')
    expect(res.assetFiles).toContain('assets/generated/bike.json')
    expect(res.assetFiles).not.toContain('assets/models/bike.js')
  })

  it('Case E: falls back an asset to json-fallback immediately when reviseCodeAsset throws on validation', async () => {
    const staged = await mkdtemp(join(tmpdir(), 'orca-repair-asset-throw-'))
    tempDirs.push(staged)
    const project = makeProject('repair-asset-throw', 4)
    const deps = makeDeps()
    const signal = new AbortController().signal
    const workingAssets: GeneratedMotionAsset[] = [makeCodeAsset('bike')]
    const workingFallbackAssets: GeneratedVideoAsset[] = []
    const shots: GeneratedShot[] = [makeCodeShot('Rolling bike', ['bike'], 'scene1-v0')]
    const plan: ProducerScript = {
      title: project.title,
      idea: project.prompt,
      language: 'en',
      shots
    }

    await scaffoldHyperFramesComposition(staged, project)
    const { codeAssets, jsonAssets, codeAssetIds } = splitMotionAssets(workingAssets)
    const initialAssetFiles = await writeAllStagedAssets(staged, codeAssets, jsonAssets)
    const initialCompositionFiles = await writeMotion3dProductionComposition({
      project,
      shots,
      codeAssetIds,
      language: plan.language,
      idea: plan.idea,
      staged,
      deps,
      signal
    })

    const request: VideoProducerRequest = async (role) => {
      if (role === 'revision') {
        return JSON.stringify({
          id: 'bike',
          label: 'bike',
          parts: ['main'],
          code: 'window.location.href = "https://invalid.example"; return { root: new THREE.Group(), parts: {} };'
        })
      }
      if (role === 'asset-artist') {
        return JSON.stringify([{ ...jsonCupAsset, id: 'bike', label: 'Fallback Bike' }])
      }
      throw new Error(`Unexpected role: ${role}`)
    }

    const adapter = makeCheckAdapter(async (dir, attempt) => {
      if (attempt === 1) {
        return 'asset:bike: runtime failure'
      }
      expect(await stat(join(dir, 'assets', 'models', 'bike.js')).catch(() => null)).toBeNull()
      expect(await readFile(join(dir, 'assets', 'generated', 'bike.json'), 'utf8')).toContain(
        'Fallback Bike'
      )
      expect(await readFile(join(dir, 'stage.js'), 'utf8')).not.toContain('./assets/models/bike.js')
      return null
    })

    const res = await runCheckWithTargetedRepair({
      staged,
      project,
      plan,
      shots,
      workingAssets,
      workingFallbackAssets,
      initialAssetFiles,
      initialCompositionFiles,
      request,
      research: null,
      adapter,
      deps,
      signal
    })

    expect(res.verified.check.passed).toBe(true)
    expect(workingAssets[0]!.mode).toBe('json-fallback')
    expect(res.assetFiles).toContain('assets/generated/bike.json')
    expect(res.assetFiles).not.toContain('assets/models/bike.js')
  })

  it('Case C: lets scene-<N> layout/overlap errors on a json-fallback scene fall through to layout clamp repair', async () => {
    const staged = await mkdtemp(join(tmpdir(), 'orca-repair-clamp-'))
    tempDirs.push(staged)
    const project = makeProject('repair-clamp', 4)
    const deps = makeDeps()
    const signal = new AbortController().signal
    const workingAssets: GeneratedMotionAsset[] = [{ mode: 'json-fallback', asset: jsonCupAsset }]
    const workingFallbackAssets: GeneratedVideoAsset[] = []
    const shots: GeneratedShot[] = [
      {
        heading: 'A very long scene heading that definitely exceeds forty four characters',
        narration: 'Cup rotates smoothly.',
        action: 'Rotate cup',
        assetIds: ['cup'],
        evidence: [1],
        transitionIn: 'cut',
        visualMode: 'json-fallback',
        motion: {
          ...validCupMotion,
          callouts: [
            { id: 'c1', label: 'One', anchor: { instanceId: 'cup', componentId: 'body' } },
            { id: 'c2', label: 'Two', anchor: { instanceId: 'cup', componentId: 'body' } },
            { id: 'c3', label: 'Three', anchor: { instanceId: 'cup', componentId: 'body' } }
          ],
          dataCards: [
            { id: 'd1', eyebrow: 'FIRST', value: '10' },
            { id: 'd2', eyebrow: 'SECOND', value: '20' }
          ]
        },
        durationSeconds: 4,
        audioSeconds: 3.5
      }
    ]
    const plan: ProducerScript = {
      title: project.title,
      idea: project.prompt,
      language: 'en',
      shots
    }

    await scaffoldHyperFramesComposition(staged, project)
    const { codeAssets, jsonAssets, codeAssetIds } = splitMotionAssets(workingAssets)
    const initialAssetFiles = await writeAllStagedAssets(staged, codeAssets, jsonAssets)
    const initialCompositionFiles = await writeMotion3dProductionComposition({
      project,
      shots,
      codeAssetIds,
      language: plan.language,
      idea: plan.idea,
      staged,
      deps,
      signal
    })

    let llmCalls = 0
    const request: VideoProducerRequest = async () => {
      llmCalls += 1
      return '{}'
    }
    const adapter = makeCheckAdapter(async (dir, attempt) => {
      if (attempt === 1) {
        return 'scene-1: text overlap between heading and cards'
      }
      const sceneHtml = await readFile(join(dir, 'compositions', 'scene-1.html'), 'utf8')
      expect(sceneHtml).toContain('FIRST')
      expect(sceneHtml).not.toContain('SECOND')
      return null
    })

    const res = await runCheckWithTargetedRepair({
      staged,
      project,
      plan,
      shots,
      workingAssets,
      workingFallbackAssets,
      initialAssetFiles,
      initialCompositionFiles,
      request,
      research: null,
      adapter,
      deps,
      signal
    })

    expect(res.verified.check.passed).toBe(true)
    expect(llmCalls).toBe(0)
    expect(shots[0]!.heading.length).toBeLessThanOrEqual(44)
    expect(shots[0]!.motion?.callouts).toHaveLength(2)
    expect(shots[0]!.motion?.dataCards).toHaveLength(1)
  })

  it('commits stage.js, existing scene module, and new code asset atomically via applyGeneratedMotionRevision', async () => {
    const root = await mkdtemp(join(tmpdir(), 'orca-revise-atomic-'))
    tempDirs.push(root)
    const services = createVideoStudioHostServices(root)
    const projectDir = join(root, 'projects', 'proj-atomic')
    const deps = makeDeps()
    const signal = new AbortController().signal

    try {
      await mkdir(join(projectDir, 'scenes'), { recursive: true })
      const oldStage = '// old stage.js\n'
      const oldScene1 = '// old scene-1.js\n'
      await writeFile(join(projectDir, 'index.html'), '<html></html>')
      await writeFile(join(projectDir, 'hyperframes.json'), '{}')
      await writeFile(join(projectDir, 'stage.js'), oldStage)
      await writeFile(join(projectDir, 'scenes', 'scene-1.js'), oldScene1)

      const { inputFingerprint } = await computeProjectInputFingerprint(projectDir)
      const txSpy = vi.spyOn(services.tx, 'runProjectTransaction')

      const adapter = makeCheckAdapter(async (dir) => {
        expect(await readFile(join(dir, 'stage.js'), 'utf8')).toBe('// new stage.js\n')
        expect(await readFile(join(dir, 'scenes', 'scene-1.js'), 'utf8')).toBe(
          '// new scene-1.js\n'
        )
        expect(await readFile(join(dir, 'assets', 'models', 'new_prop.js'), 'utf8')).toBe(
          '// new prop asset\n'
        )
        return null
      })

      const verified = await applyGeneratedMotionRevision({
        projectId: 'proj-atomic',
        projectDir,
        expectedRevision: inputFingerprint,
        stageJs: '// new stage.js\n',
        extraFiles: [
          { relativePath: 'scenes/scene-1.js', content: '// new scene-1.js\n' },
          { relativePath: 'assets/models/new_prop.js', content: '// new prop asset\n' }
        ],
        adapter,
        deps,
        locks: services.locks,
        tx: services.tx,
        signal
      })

      expect(verified.check.passed).toBe(true)
      expect(txSpy).toHaveBeenCalledTimes(1)
      expect(txSpy.mock.calls[0]![0].operations).toEqual([
        {
          relativePath: 'stage.js',
          content: '// new stage.js\n',
          expectedSha256: createHash('sha256').update(oldStage).digest('hex')
        },
        {
          relativePath: 'scenes/scene-1.js',
          content: '// new scene-1.js\n',
          expectedSha256: createHash('sha256').update(oldScene1).digest('hex')
        },
        {
          relativePath: 'assets/models/new_prop.js',
          content: '// new prop asset\n',
          expectedSha256: null
        }
      ])
      expect(await readFile(join(projectDir, 'stage.js'), 'utf8')).toBe('// new stage.js\n')
      expect(await readFile(join(projectDir, 'scenes', 'scene-1.js'), 'utf8')).toBe(
        '// new scene-1.js\n'
      )
      expect(await readFile(join(projectDir, 'assets', 'models', 'new_prop.js'), 'utf8')).toBe(
        '// new prop asset\n'
      )
    } finally {
      await services.watcher.dispose()
      services.trustStore.close()
    }
  })
})
