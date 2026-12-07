import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { VideoStudioProjectSchema } from '../../../shared/video-studio/video-studio-project'
import { getBuiltinStylePreset } from '../style/builtin-style-presets'
import {
  appendQaFindingsLog,
  computeQaOverallScore,
  summarizeRecurringQaRules
} from './creative-qa-findings-log'
import { loadProceduralAssetLibrary } from './motion3d-asset-library'
import {
  GeneratedSceneMotionSchema,
  GeneratedVideoAssetSchema,
  validateGeneratedSceneMotion
} from './motion3d-assets'
import { buildMotion3dComposition } from './motion3d-composition'
import { resolveMotion3dVisualDefaults } from './motion3d-visual-style'
import { designProducerAssets, type ProducerScript } from './video-producer-planning'

const tempDirs: string[] = []

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

it('validates extended procedural shapes, material presets, and enforces component limits', () => {
  const richAsset = GeneratedVideoAssetSchema.parse({
    id: 'science-rig',
    label: 'Lab apparatus',
    components: [
      { id: 'root', shape: 'group' },
      {
        id: 'capsule-part',
        parentId: 'root',
        shape: 'capsule',
        size: [0.4, 1.2, 0.4],
        material: { color: '#38bdf8', preset: 'rubber' }
      },
      {
        id: 'cone-part',
        parentId: 'root',
        shape: 'cone',
        size: [0.6, 0.9, 0.6],
        material: { color: '#f59e0b', preset: 'matte' }
      },
      {
        id: 'ring',
        parentId: 'root',
        shape: 'torus',
        size: [0.8, 0.8, 0.8],
        tubeRatio: 0.18,
        material: { color: '#e2e8f0', preset: 'metal' }
      },
      {
        id: 'housing',
        parentId: 'root',
        shape: 'roundedBox',
        size: [1.2, 0.8, 0.6],
        radius: 0.12,
        material: { color: '#94a3b8', preset: 'matte', toon: true }
      },
      {
        id: 'bottle',
        parentId: 'root',
        shape: 'lathe',
        size: [0.7, 1.1, 0.7],
        profile: [
          [0, -0.5],
          [0.45, -0.5],
          [0.45, 0.2],
          [0.2, 0.5]
        ],
        material: { color: '#e0f2fe', preset: 'glass' }
      },
      {
        id: 'arrow-icon',
        parentId: 'root',
        shape: 'extrude',
        size: [0.6, 0.6, 0.15],
        points: [
          [-0.4, -0.2],
          [0.1, -0.2],
          [0.1, -0.45],
          [0.45, 0],
          [0.1, 0.45],
          [0.1, 0.2],
          [-0.4, 0.2]
        ],
        bevel: true,
        material: { color: '#facc15', preset: 'emissive', emissiveIntensity: 1.6 }
      }
    ]
  })
  expect(richAsset.components).toHaveLength(7)

  const tooManyComponents = Array.from({ length: 33 }, (_, i) => ({
    id: `part-${i}`,
    shape: 'box' as const,
    size: [0.2, 0.2, 0.2] as [number, number, number],
    material: { color: '#ffffff' }
  }))
  expect(
    GeneratedVideoAssetSchema.safeParse({
      id: 'oversized',
      label: 'Too many parts',
      components: tooManyComponents
    }).success
  ).toBe(false)
})

it('reuses built-in mascot and common library assets without invoking asset-artist LLM', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'orca-asset-lib-'))
  tempDirs.push(dir)
  await mkdir(join(dir, 'library'), { recursive: true })
  await writeFile(
    join(dir, 'library', 'mascot.json'),
    JSON.stringify({
      id: 'mascot',
      label: 'Custom Channel Mascot',
      components: [
        {
          id: 'head',
          shape: 'sphere',
          size: [0.6, 0.6, 0.6],
          material: { color: '#22c55e', preset: 'matte', toon: true }
        }
      ]
    })
  )

  const library = await loadProceduralAssetLibrary(dir)
  expect(library.get('mascot')?.label).toBe('Custom Channel Mascot')
  expect(library.has('table')).toBe(true)
  expect(library.has('cup')).toBe(true)
  expect(library.has('ball')).toBe(true)
  expect(library.has('lamp')).toBe(true)

  let llmCalls = 0
  const plan: ProducerScript = {
    title: 'Cup and Mascot',
    idea: 'Show cup on table with mascot.',
    language: 'en',
    shots: [
      {
        heading: 'Setup',
        narration: 'Our mascot places a cup on the table.',
        action: 'Place cup on table',
        assetIds: ['mascot', 'table', 'cup'],
        evidence: [1],
        transitionIn: 'cut'
      },
      {
        heading: 'Payoff',
        narration: 'The lamp glows beside the cup.',
        action: 'Turn on lamp',
        assetIds: ['lamp', 'cup'],
        evidence: [1],
        transitionIn: 'match-cut'
      }
    ]
  }
  const assets = await designProducerAssets(
    async () => {
      llmCalls += 1
      return '[]'
    },
    plan,
    new AbortController().signal,
    { projectDir: dir }
  )
  expect(llmCalls).toBe(0)
  expect(assets.map((asset) => asset.id).sort()).toEqual(['cup', 'lamp', 'mascot', 'table'])
})

it('wires Style Profile defaults, disables post-process in draft, and compiles camera presets & transitions', () => {
  const style = getBuiltinStylePreset('clean-editorial-01')
  const draftVisuals = resolveMotion3dVisualDefaults({ styleProfile: style, quality: 'draft' })
  expect(draftVisuals.renderMode).toBe('toon')
  expect(draftVisuals.background).toBe(style?.visual.palette.background)
  expect(draftVisuals.draftMode).toBe(true)
  expect(draftVisuals.postProcess?.bloom).toBe(false)

  const project = VideoStudioProjectSchema.parse({
    id: 'p2-visual',
    title: 'Visual test',
    prompt: '',
    aspectRatio: '9:16',
    durationSeconds: 6,
    workflowStage: 'production',
    createdAt: 0,
    updatedAt: 0
  })
  const motion = GeneratedSceneMotionSchema.parse({
    assets: [{ assetId: 'cup' }],
    camera: {
      position: [0, 2, 5],
      target: [0, 0, 0],
      preset: { type: 'dolly-in', amount: 0.4, ease: 'easeInOut' }
    },
    world: { lightingPreset: 'neon-night', renderMode: 'toon' },
    tracks: [
      {
        target: { assetId: 'cup' },
        property: 'rotation',
        axis: 'y',
        keyframes: [
          { at: 0, value: 0 },
          { at: 1, value: 1.5 }
        ]
      }
    ],
    beats: [{ at: 0.5, action: 'Cup rotates to show cross section' }]
  })

  const built = buildMotion3dComposition(
    project,
    [
      {
        heading: 'Hook',
        narration: 'Look closely.',
        beat: 'hook',
        transitionIn: 'wipe-object',
        motion,
        durationSeconds: 3,
        audioSeconds: 2.5
      },
      {
        heading: 'Mechanism',
        narration: 'Inside the glass wall.',
        beat: 'mechanism',
        transitionIn: 'push',
        motion,
        durationSeconds: 3,
        audioSeconds: 2.5
      }
    ],
    'en',
    undefined,
    draftVisuals
  )

  expect(built.indexHtml).toContain('id="motion-wipe"')
  expect(built.indexHtml).toContain('xPercent: 12')
  expect(built.stageJs).toContain('applyCameraPreset')
  expect(built.stageJs).toContain('MeshToonMaterial')
  expect(built.stageJs).toContain('"motionSpeed":1.35')
  expect(built.stageJs).toContain('"motionSpeed":0.85')
})

it('scores QA rubric, logs findings to qa-findings.jsonl, and summarizes recurring animator rules', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'orca-qa-log-'))
  tempDirs.push(dir)

  const score = computeQaOverallScore({
    actionLegibility: 8,
    subjectClarity: 9,
    subtitleContrast: 7,
    beatAlignment: 8
  })
  expect(score).toBe(8)
  expect(
    computeQaOverallScore({
      actionLegibility: 8,
      subjectClarity: 9,
      subtitleContrast: 7,
      beatAlignment: 8,
      depthAndFraming: 6
    })
  ).toBe(7.6)

  await appendQaFindingsLog(dir, {
    timestamp: '2026-12-07T00:00:00.000Z',
    projectId: 'p1',
    attempt: 0,
    status: 'revision',
    qaScore: 6.2,
    findings: [
      {
        sceneId: 'scene-1',
        atSeconds: 1.2,
        message: 'Primary object drifts out of frame on the right.'
      },
      { sceneId: 'scene-2', atSeconds: 3.1, message: 'Low subtitle contrast over bright floor.' },
      {
        sceneId: 'scene-3',
        atSeconds: 4.5,
        message: 'Wheel spokes look disconnected and floating in a flat 2D side-view.'
      }
    ]
  })
  await appendQaFindingsLog(dir, {
    timestamp: '2026-12-07T00:00:00.000Z',
    projectId: 'p1',
    attempt: 1,
    status: 'revision',
    qaScore: 6.8,
    findings: [
      { sceneId: 'scene-1', atSeconds: 1.4, message: 'Object is still clipped out of frame.' },
      { sceneId: 'scene-3', atSeconds: 4.7, message: 'Parts are still sunk below the floor.' }
    ]
  })

  const rules = await summarizeRecurringQaRules(dir, 2)
  expect(rules).toHaveLength(2)
  expect(rules.some((rule) => rule.includes('frustum'))).toBe(true)
  expect(rules.some((rule) => rule.includes('kit.fitPortrait'))).toBe(true)
})

it('validates editorial X-ray edges, grid, flowStreams, callouts, and dataCards and compiles editorial overlay', () => {
  const xrayAsset = GeneratedVideoAssetSchema.parse({
    id: 'xray_box',
    label: 'X-Ray Technical Casing',
    components: [
      {
        id: 'housing',
        shape: 'roundedBox',
        size: [2, 1.4, 1],
        radius: 0.08,
        material: {
          color: '#e2e8f0',
          preset: 'glass',
          opacity: 0.28,
          wireframeEdges: { color: '#1e293b', opacity: 0.78 }
        }
      },
      {
        id: 'rotor',
        shape: 'cylinder',
        size: [0.6, 0.2, 0.6],
        material: { color: '#0284c7', preset: 'metal' }
      }
    ]
  })

  const editorialMotion = GeneratedSceneMotionSchema.parse({
    assets: [{ assetId: 'xray_box', instanceId: 'unit_a' }],
    camera: { position: [0, 2, 6], target: [0, 0, 0] },
    world: {
      lightingPreset: 'editorial-paper',
      grid: { enabled: true, cellSize: 0.6, opacity: 0.3 }
    },
    eyebrow: 'TEKNIK · SIKLUS UDARA',
    brandTag: 'yok bedah',
    overlayStyle: 'editorial',
    flowStreams: [
      {
        id: 'hot_air',
        points: [
          [-1, 1.2, 0],
          [0, 0.4, 0],
          [1, -0.5, 0]
        ],
        count: 24,
        speed: 1.2,
        spread: 0.25,
        color: '#dc2626',
        secondaryColor: '#0284c7'
      }
    ],
    callouts: [
      {
        id: 'rotor_label',
        label: 'Kompresor',
        anchor: { instanceId: 'unit_a', componentId: 'rotor' },
        screenOffset: [12, -14],
        tone: 'warm'
      }
    ],
    dataCards: [
      {
        id: 'btu_card',
        eyebrow: 'BUTUH · 12 × 500',
        value: '6.000',
        animateFrom: 500,
        animateTo: 6000,
        unit: 'BTU/jam',
        dots: { count: 6, filled: 5 },
        footerLeft: '÷ 9.000 =',
        badge: '0,67 PK',
        badgeTone: 'yellow'
      }
    ],
    tracks: [
      {
        target: { instanceId: 'unit_a', componentId: 'rotor' },
        property: 'rotation',
        axis: 'y',
        keyframes: [
          { at: 0, value: 0 },
          { at: 1, value: 6.28 }
        ]
      }
    ],
    beats: [{ at: 0.5, action: 'Rotor spins while air stream cools' }]
  })

  expect(() => validateGeneratedSceneMotion(editorialMotion, [xrayAsset])).not.toThrow()
  expect(() =>
    validateGeneratedSceneMotion(
      {
        ...editorialMotion,
        callouts: [
          {
            id: 'bad_ref',
            label: 'Missing',
            anchor: { instanceId: 'unit_a', componentId: 'nonexistent' }
          }
        ]
      },
      [xrayAsset]
    )
  ).toThrow(/Unknown callout component/)

  const project = VideoStudioProjectSchema.parse({
    id: 'editorial-test',
    title: 'Editorial 3D Test',
    prompt: '',
    aspectRatio: '9:16',
    durationSeconds: 5,
    workflowStage: 'production',
    createdAt: 0,
    updatedAt: 0
  })
  const built = buildMotion3dComposition(
    project,
    [
      {
        heading: 'Tenaga kuda',
        narration: 'Nah, PK itu aslinya satuan tenaga kuda.',
        motion: editorialMotion,
        durationSeconds: 5,
        audioSeconds: 4.5
      }
    ],
    'id'
  )

  expect(built.indexHtml).toContain('data-overlay-style="editorial"')
  expect(built.scenes[0]).toContain('motion-brand-pill')
  expect(built.scenes[0]).toContain('motion-eyebrow')
  expect(built.scenes[0]).toContain('data-counter-from="500"')
  expect(built.stageJs).toContain('EdgesGeometry')
  expect(built.stageJs).toContain('buildFlowStreams')
  expect(built.stageJs).toContain('updateEditorialCallouts')
})
