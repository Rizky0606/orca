import { expect, it } from 'vitest'
import { VideoStudioProjectSchema } from '../../../shared/video-studio/video-studio-project'
import { CINEMA_KIT_SOURCE } from './motion3d-cinema-kit'
import { buildMotion3dComposition } from './motion3d-composition'
import { GeneratedSceneMotionSchema } from './motion3d-assets'
import { renderEditorialSceneHeader } from './motion3d-editorial-overlay'
import { GeneratedSceneCodeSchema } from './motion3d-scene-coder'
import { STAGE_EDITORIAL_RUNTIME_SOURCE } from './motion3d-stage-editorial-runtime'
import { STAGE_SCENE_SOURCE } from './motion3d-stage-scene'

const motion = GeneratedSceneMotionSchema.parse({
  assets: [{ assetId: 'paper' }],
  camera: { position: [3, 2, 5], target: [0, 0, 0] },
  tracks: [
    {
      target: { assetId: 'paper' },
      property: 'rotation',
      axis: 'y',
      keyframes: [
        { at: 0, value: 0 },
        { at: 1, value: 1 }
      ]
    }
  ],
  beats: [{ at: 0.5, action: 'Paper turns' }]
})

it('renders untrusted model text as literal text without changing the stage script', () => {
  const project = VideoStudioProjectSchema.parse({
    id: 'motion3d-fixture',
    title: '<i>Title</i>',
    prompt: '',
    aspectRatio: '9:16',
    durationSeconds: 5,
    workflowStage: 'production',
    createdAt: 0,
    updatedAt: 0
  })
  const shot = {
    heading: 'Heading',
    narration: 'Narration',
    motion,
    durationSeconds: 5,
    audioSeconds: 4
  }
  const ordinary = buildMotion3dComposition(project, [shot])
  const untrusted = buildMotion3dComposition(project, [
    { ...shot, heading: '<b>Heading</b>', narration: '</p><b>Caption</b>&' }
  ])

  expect(untrusted.indexHtml).toContain('<title>&lt;i&gt;Title&lt;/i&gt;</title>')
  expect(untrusted.scenes[0]).toContain('<h1>&lt;b&gt;Heading&lt;/b&gt;</h1>')
  expect(untrusted.indexHtml).toContain('&lt;/p&gt;&lt;b&gt;Caption&lt;/b&gt;&amp;')
  expect(untrusted.stageJs).toBe(ordinary.stageJs)
})

it('mounts a Remotion visual and its narration in the same frame slot', () => {
  const project = VideoStudioProjectSchema.parse({
    id: 'hybrid-fixture',
    title: 'Energy comparison',
    prompt: '',
    aspectRatio: '9:16',
    durationSeconds: 7,
    workflowStage: 'production',
    createdAt: 0,
    updatedAt: 0
  })
  const result = buildMotion3dComposition(project, [
    {
      heading: 'Power plug',
      narration: 'The plug powers the standby circuit.',
      motion,
      durationSeconds: 3,
      audioSeconds: 2
    },
    {
      heading: 'Energy comparison',
      narration: 'The bars compare standby power.',
      engine: 'remotion',
      durationSeconds: 4,
      audioSeconds: 3
    }
  ])

  expect(result.productionPlan.scenes[1]).toMatchObject({
    engine: 'remotion',
    startFrame: 90,
    durationFrames: 120,
    renderedVisualFile: 'assets/video/scene-2.mp4'
  })
  expect(result.indexHtml).toContain(
    'src="./assets/video/scene-2.mp4" data-start="3" data-duration="4"'
  )
  expect(result.indexHtml).toContain('src="./assets/audio/scene-2.wav" data-start="3"')
  expect(result.productionPlan.scenes[0].assetFiles).toEqual(['assets/generated/paper.json'])
})

it('strips duplicate numeric prefix from lab-hud eyebrow', () => {
  const html = renderEditorialSceneHeader({
    heading: 'Sepeda terus melaju',
    eyebrow: '01 · PERTANYAAN',
    overlayStyle: 'lab-hud',
    sceneIndex: 0,
    totalScenes: 6
  })
  expect(html).toContain('01 · PERTANYAAN')
  expect(html).not.toContain('01 · 01 ·')
})

it('normalizes TorusGeometry outer radius, enables PMREM studio IBL, and embeds CINEMA_KIT_SOURCE in stage.js', () => {
  expect(STAGE_SCENE_SOURCE).toContain('0.5 - tubeR')
  expect(STAGE_SCENE_SOURCE).toContain('createStudioEnvironment(output)')
  expect(STAGE_SCENE_SOURCE).toContain('PCFSoftShadowMap')
  expect(STAGE_SCENE_SOURCE).toContain('FogExp2')
  expect(CINEMA_KIT_SOURCE).toContain('PMREMGenerator')
  expect(CINEMA_KIT_SOURCE).toContain('createStudioEnvironment')
  expect(CINEMA_KIT_SOURCE).toContain('createCinemaKit')
  expect(CINEMA_KIT_SOURCE).toContain('fitPortrait')
  expect(CINEMA_KIT_SOURCE).toContain('orbitCamera')
  expect(CINEMA_KIT_SOURCE).toContain('canvasTexture')

  const project = VideoStudioProjectSchema.parse({
    id: 'cinema-kit-stage-fixture',
    title: 'Cinema Kit Stage',
    prompt: '',
    aspectRatio: '16:9',
    durationSeconds: 5,
    workflowStage: 'production',
    createdAt: 0,
    updatedAt: 0
  })
  const composed = buildMotion3dComposition(project, [
    {
      heading: 'Heading',
      narration: 'Narration',
      motion,
      durationSeconds: 5,
      audioSeconds: 4
    }
  ])
  expect(composed.stageJs).toContain('function createStudioEnvironment(renderer)')
  expect(composed.stageJs).toContain('function createCinemaKit()')
  expect(composed.stageJs).toContain('0.5 - tubeR')

  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: new Function evaluates the embedded CINEMA_KIT_SOURCE string under test and returns { createStudioEnvironment, createCinemaKit }.
  const loadCinemaKit = new Function(
    'THREE',
    `${CINEMA_KIT_SOURCE}; return { createStudioEnvironment, createCinemaKit }`
  ) as (three: unknown) => {
    createStudioEnvironment: (renderer: unknown) => unknown
    createCinemaKit: () => {
      mat: (color: string, opts?: Record<string, unknown>) => Record<string, unknown>
      [key: string]: unknown
    }
  }
  const missingPmrem = loadCinemaKit({
    MeshStandardMaterial: class {
      constructor(params: Record<string, unknown>) {
        Object.assign(this, params)
      }
    }
  })
  expect(missingPmrem.createStudioEnvironment({})).toBeNull()
  const throwingPmrem = loadCinemaKit({
    PMREMGenerator: class {
      constructor() {
        throw new Error('headless stub')
      }
    }
  })
  expect(throwingPmrem.createStudioEnvironment({})).toBeNull()
  const kit = missingPmrem.createCinemaKit()
  expect(kit.mat('#ff0000', { preset: 'metal', roughness: 0.5, metalness: 0.3 })).toMatchObject({
    color: '#ff0000',
    roughness: 0.5,
    metalness: 0.3
  })
  expect(Object.isFrozen(kit)).toBe(true)
  expect(Object.keys(kit)).toEqual([
    'clamp',
    'lerp',
    'fract',
    'smooth',
    'easeInOut',
    'rand',
    'mat',
    'emitter',
    'roundedBlock',
    'tube',
    'extrude',
    'lathe',
    'coin',
    'ring',
    'canvasTexture',
    'particles',
    'groundObject',
    'fitPortrait',
    'orbitCamera'
  ])
})

it('builds a hybrid composition mixing a code scene and a json-fallback scene', () => {
  const project = VideoStudioProjectSchema.parse({
    id: 'hybrid-codegen-fixture',
    title: 'Hybrid Three.js Composition',
    prompt: '',
    aspectRatio: '9:16',
    durationSeconds: 8,
    workflowStage: 'production',
    createdAt: 0,
    updatedAt: 0
  })
  const sceneCode = GeneratedSceneCodeSchema.parse({
    code: [
      'const root = new THREE.Group();',
      'const bike = assets["bike"]();',
      'const mascot = assets["mascot"]();',
      'kit.fitPortrait(bike.root, { maxWidth: 2.1, groundY: 0 });',
      'root.add(bike.root, mascot.root);',
      'return {',
      '  root,',
      '  anchors: { rear_wheel: bike.parts.wheel },',
      '  update(localSeconds, progress, camera) {',
      '    bike.parts.wheel.rotation.z = -localSeconds * 4;',
      '    kit.orbitCamera(camera, { target: [0, 0.7, 0], radius: 6.8, azimuth: [0.5, -0.25], elevation: 2.1, fov: 36 }, progress);',
      '  }',
      '};'
    ].join('\n'),
    hud: {
      eyebrow: 'FENOMENA',
      overlayStyle: 'lab-hud',
      emphasisWords: ['roda'],
      callouts: [{ id: 'wheel', label: 'Roda Belakang', anchor: { anchorKey: 'rear_wheel' } }],
      dataCards: [{ id: 'rpm', eyebrow: 'PUTARAN', value: '120', unit: 'RPM' }]
    },
    beats: [{ at: 0.4, action: 'Rear wheel spins smoothly' }]
  })

  const built = buildMotion3dComposition(
    project,
    [
      {
        heading: 'Sepeda melaju',
        narration: 'Roda berputar menjaga keseimbangan.',
        assetIds: ['bike', 'mascot'],
        visualMode: 'code',
        sceneCode,
        durationSeconds: 4,
        audioSeconds: 3.5
      },
      {
        heading: 'Lembar kertas',
        narration: 'Kertas menunjukkan arah gaya.',
        visualMode: 'json-fallback',
        motion,
        durationSeconds: 4,
        audioSeconds: 3.5
      }
    ],
    'id',
    undefined,
    undefined,
    undefined,
    ['bike']
  )

  expect(built.sceneModules).toHaveLength(1)
  expect(built.sceneModules[0]!.file).toBe('scenes/scene-1.js')
  expect(built.sceneModules[0]!.content).toContain(
    'export function createScene(THREE, kit, assets)'
  )
  expect(built.sceneModules[0]!.content).toContain('export const hud =')

  expect(built.productionPlan.scenes[0]).toMatchObject({
    sceneId: 'scene-1',
    visualMode: 'code',
    sceneCodeFile: 'scenes/scene-1.js',
    assetFiles: ['assets/models/bike.js', 'assets/generated/mascot.json']
  })
  expect(built.productionPlan.scenes[1]).toMatchObject({
    sceneId: 'scene-2',
    visualMode: 'json-fallback',
    assetFiles: ['assets/generated/paper.json']
  })
  expect(built.productionPlan.scenes[1]!.sceneCodeFile).toBeUndefined()

  expect(built.stageJs).toContain('./assets/models/bike.js')
  expect(built.stageJs).toContain('./scenes/scene-1.js')
  expect(built.stageJs).toContain('assets/generated/mascot.json')
  expect(built.stageJs).toContain('assets/generated/paper.json')
  expect(built.stageJs).toContain('window.__hfSceneErrors')
  expect(built.stageJs).toContain('resolveViewAnchor')
  expect(built.scenes[0]).toContain('01 · FENOMENA')
  expect(built.scenes[0]).toContain('PUTARAN')

  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: new Function evaluates the embedded STAGE_EDITORIAL_RUNTIME_SOURCE string under test and returns resolveViewAnchor.
  const loadResolveViewAnchor = new Function(
    'THREE',
    `${STAGE_EDITORIAL_RUNTIME_SOURCE}; return resolveViewAnchor`
  ) as (three: unknown) => (anchors: Record<string, unknown> | undefined, key: string) => unknown
  const resolveViewAnchor = loadResolveViewAnchor({
    Vector3: class {},
    Object3D: class {},
    Color: class {}
  })
  const wheelObj = { name: 'rear_wheel' }
  expect(resolveViewAnchor({ rear_wheel: wheelObj }, 'rear_wheel')).toBe(wheelObj)
  expect(resolveViewAnchor({ rearWheel: wheelObj }, 'rearwheel')).toBe(wheelObj)
  expect(resolveViewAnchor({ rearWheel: wheelObj }, 'rear_wheel')).toBe(wheelObj)
  expect(resolveViewAnchor({ rearWheel: wheelObj }, 'toString')).toBeUndefined()
  expect(resolveViewAnchor({ rearWheel: wheelObj }, 'constructor')).toBeUndefined()
})
