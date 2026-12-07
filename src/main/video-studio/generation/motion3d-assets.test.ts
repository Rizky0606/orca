import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { inspectProjectAssetRegistry } from '../assets/project-asset-registry'
import {
  designCodeAssetsWithFallback,
  reviseCodeAsset,
  type GeneratedCodeAsset
} from './motion3d-asset-coder'
import {
  GeneratedSceneMotionSchema,
  GeneratedVideoAssetSchema,
  validateGeneratedSceneMotion,
  type GeneratedSceneMotion,
  type GeneratedVideoAsset
} from './motion3d-assets'
import type { ProducerScript, VideoProducerRequest } from './video-producer-planning'
import { writeGeneratedCodeAssets, writeGeneratedVideoAssets } from './write-motion3d-assets'

const sheet: GeneratedVideoAsset = {
  id: 'sample',
  label: 'Paper sample',
  components: [
    { id: 'assembly', shape: 'group' },
    {
      id: 'sheet',
      parentId: 'assembly',
      shape: 'sheet',
      size: [3, 2, 0.015],
      material: { color: '#ffcc55' }
    }
  ]
}
const motion: GeneratedSceneMotion = {
  assets: [{ assetId: 'sample' }],
  camera: { position: [2, 2, 7], target: [0, 0, 0] },
  tracks: [
    {
      target: { assetId: 'sample', componentId: 'sheet' },
      property: 'bend',
      keyframes: [
        { at: 0, value: 0 },
        { at: 0.8, value: 1.4, ease: 'easeInOut' }
      ]
    }
  ],
  beats: [{ at: 0.4, action: 'The sheet curls away from the surface.' }]
}

const directories: string[] = []
afterEach(async () => {
  await Promise.all(directories.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

describe('procedural motion assets', () => {
  it('rejects cyclic hierarchies and does not accept executable or remote asset fields', () => {
    const [assembly, paper] = sheet.components
    expect(() =>
      GeneratedVideoAssetSchema.parse({
        ...sheet,
        components: [{ ...assembly, parentId: 'sheet' }, paper]
      })
    ).toThrow(/cycle/i)
    expect(
      GeneratedVideoAssetSchema.safeParse({
        ...sheet,
        components: [assembly, { ...paper, src: 'https://example.test/sheet.js' }]
      }).success
    ).toBe(false)
  })

  it('rejects conflicting lanes, invalid targets, and semantic beats with no visible motion', () => {
    const [bend] = motion.tracks
    expect(GeneratedSceneMotionSchema.safeParse({ ...motion, tracks: [bend, bend] }).success).toBe(
      false
    )
    expect(
      GeneratedSceneMotionSchema.safeParse({
        ...motion,
        tracks: [
          {
            ...bend,
            keyframes: [
              { at: 0.5, value: 0 },
              { at: 0.5, value: 1 }
            ]
          }
        ]
      }).success
    ).toBe(false)
    expect(() =>
      validateGeneratedSceneMotion(
        { ...motion, tracks: [{ ...bend, target: { assetId: 'sample', componentId: 'absent' } }] },
        [sheet]
      )
    ).toThrow(/absent/)
    expect(() =>
      validateGeneratedSceneMotion(
        {
          ...motion,
          tracks: [{ ...bend, target: { assetId: 'sample', componentId: 'assembly' } }]
        },
        [sheet]
      )
    ).toThrow(/bend.*sheet/i)
    const snapped = GeneratedSceneMotionSchema.parse({
      ...motion,
      beats: [{ at: 0.9, action: 'The sheet curls here.' }]
    })
    expect(snapped.beats[0]?.at).toBe(0.8)
    expect(() =>
      validateGeneratedSceneMotion(
        {
          ...motion,
          tracks: [
            {
              target: 'camera',
              property: 'position',
              axis: 'x',
              keyframes: [
                { at: 0, value: 0 },
                { at: 1, value: 2 }
              ]
            }
          ],
          beats: [{ at: 0.4, action: 'The camera pans without moving the sheet.' }]
        },
        [sheet]
      )
    ).toThrow(/beat/i)
  })

  it('addresses two independent sheets among 31 placements of the same model', () => {
    const [bend] = motion.tracks
    const shot: GeneratedSceneMotion = {
      ...motion,
      assets: Array.from({ length: 31 }, (_, index) => ({
        assetId: 'sample',
        instanceId: `paper-${index}`,
        position: [index - 15, 0, 0]
      })),
      tracks: [
        { ...bend, target: { instanceId: 'paper-0', componentId: 'sheet' } },
        { ...bend, target: { instanceId: 'paper-30', componentId: 'sheet' } }
      ]
    }
    validateGeneratedSceneMotion(shot, [sheet])
    expect(() => validateGeneratedSceneMotion({ ...shot, tracks: [bend] }, [sheet])).toThrow(
      /ambiguous.*sample/i
    )
    expect(() =>
      validateGeneratedSceneMotion(
        {
          ...shot,
          tracks: [{ ...bend, target: { instanceId: 'paper-0', componentId: 'assembly' } }]
        },
        [sheet]
      )
    ).toThrow(/bend.*sheet/i)
    expect(() =>
      validateGeneratedSceneMotion(
        {
          ...shot,
          tracks: [{ ...bend, target: { instanceId: 'unplaced', componentId: 'sheet' } }]
        },
        [sheet]
      )
    ).toThrow(/unknown.*unplaced/i)
  })

  it('rejects legacy and explicit aliases of the same lane and colliding placement identities', () => {
    const [bend] = motion.tracks
    expect(() =>
      GeneratedSceneMotionSchema.parse({
        ...motion,
        tracks: [bend, { ...bend, target: { instanceId: 'sample', componentId: 'sheet' } }]
      })
    ).toThrow(/duplicate motion lane/i)
    expect(() =>
      GeneratedSceneMotionSchema.parse({
        ...motion,
        assets: [...motion.assets, { assetId: 'different', instanceId: 'sample' }]
      })
    ).toThrow(/duplicate.*sample/i)
  })

  it('allows an authored section reveal but rejects missing, undeclared and out-of-range cuts', () => {
    const [assembly, paper] = sheet.components
    if (paper.shape !== 'sheet') {
      throw new Error('Fixture must use a sheet component')
    }
    const shell = {
      ...paper,
      section: { axis: 'x' as const, offset: -1, capComponentId: 'cap' }
    }
    const asset = GeneratedVideoAssetSchema.parse({
      ...sheet,
      components: [
        assembly,
        shell,
        {
          id: 'cap',
          parentId: 'sheet',
          shape: 'box',
          size: [0.01, 2, 0.015],
          material: { color: '#b57824' }
        }
      ]
    })
    const shot: GeneratedSceneMotion = {
      ...motion,
      camera: { ...motion.camera, orthographicSize: 5 },
      world: {
        background: '#182238',
        ground: { color: '#303848', height: -2 },
        lights: { key: { intensity: 4, position: [2, 7, 6] } }
      },
      tracks: [
        {
          target: { instanceId: 'sample', componentId: 'sheet' },
          property: 'clipOffset',
          keyframes: [
            { at: 0, value: -1 },
            { at: 1, value: 1 }
          ]
        },
        {
          target: 'keyLight',
          property: 'intensity',
          keyframes: [
            { at: 0, value: 4 },
            { at: 1, value: 2 }
          ]
        }
      ]
    }
    validateGeneratedSceneMotion(shot, [asset])
    expect(() => validateGeneratedSceneMotion(shot, [sheet])).toThrow(/clip.*section/i)
    expect(() =>
      GeneratedVideoAssetSchema.parse({ ...sheet, components: [assembly, shell] })
    ).toThrow(/cap.*child/i)
    expect(() =>
      GeneratedSceneMotionSchema.parse({
        ...shot,
        tracks: [
          {
            ...shot.tracks[0],
            keyframes: [
              { at: 0, value: -1 },
              { at: 1, value: 100 }
            ]
          }
        ]
      })
    ).toThrow(/out of range.*clipOffset/i)
    expect(() =>
      GeneratedSceneMotionSchema.parse({ ...shot, camera: { ...shot.camera, fov: 33 } })
    ).toThrow(/orthographicSize.*fov/i)
  })

  it('registers local geometry with checksums and updates one asset without erasing another', async () => {
    const staged = await mkdtemp(join(tmpdir(), 'orca-procedural-asset-'))
    directories.push(staged)
    await writeGeneratedVideoAssets(staged, [sheet])
    await writeGeneratedVideoAssets(staged, [{ ...sheet, id: 'other' }])
    const paths = await writeGeneratedVideoAssets(staged, [{ ...sheet, label: 'Revised paper' }])
    expect(paths).toContain('assets/asset-registry.json')
    expect(paths).toContain('assets/generated/sample.json')
    const registry = await inspectProjectAssetRegistry(staged)
    expect(registry.invariantErrors).toEqual({})
    expect(registry.assets).toMatchObject([
      {
        id: 'sample',
        name: 'Revised paper',
        version: 2,
        format: 'procedural-json',
        provenance: { source: 'generated' },
        states: {
          default: {
            file: 'assets/generated/sample.json',
            sha256: expect.stringMatching(/^[a-f0-9]{64}$/)
          }
        },
        components: [
          { id: 'assembly' },
          {
            id: 'sheet',
            parentComponentId: 'assembly',
            allowedTransforms: expect.arrayContaining(['morph'])
          }
        ]
      },
      { id: 'other', version: 1 }
    ])
    expect(
      JSON.parse(await readFile(join(staged, 'assets', 'generated', 'sample.json'), 'utf8'))
    ).toMatchObject({
      label: 'Revised paper',
      components: [{ id: 'assembly' }, { id: 'sheet', shape: 'sheet' }]
    })
  })

  it('does not overwrite an unregistered file at the generated asset path', async () => {
    const staged = await mkdtemp(join(tmpdir(), 'orca-procedural-asset-'))
    directories.push(staged)
    const directory = join(staged, 'assets', 'generated')
    const file = join(directory, 'sample.json')
    await mkdir(directory, { recursive: true })
    await writeFile(file, 'Existing project data')
    await expect(writeGeneratedVideoAssets(staged, [sheet])).rejects.toThrow(/already exists/i)
    expect(await readFile(file, 'utf8')).toBe('Existing project data')
  })
})

const validBikeCode = `
const root = new THREE.Group();
const wheel = kit.ring(0.45, 0.06, kit.mat('#1e293b', { preset: 'rubber' }));
wheel.position.set(0, 0.45, 0);
root.add(wheel);
kit.groundObject(root, 0);
return { root, parts: { wheel } };
`.trim()

const samplePlan: ProducerScript = {
  title: 'Bicycle Stability',
  idea: 'Show why a rolling bicycle stays upright.',
  language: 'en',
  shots: [
    {
      heading: 'Rolling wheel',
      narration: 'The bicycle rolls forward down the ramp.',
      action: 'Bicycle accelerates across the ramp while mascot watches.',
      assetIds: ['mascot', 'bike', 'ramp'],
      evidence: [1],
      transitionIn: 'cut'
    },
    {
      heading: 'Wheel detail',
      narration: 'Spinning spokes keep momentum visible.',
      action: 'Close-up on the rotating bicycle wheel.',
      assetIds: ['bike'],
      evidence: [1],
      transitionIn: 'match-cut'
    }
  ]
}

describe('modular Three.js code asset coder', () => {
  it('repairs sandbox violations, falls back per asset after 2 failed repairs, and preserves sibling code assets', async () => {
    const logs: string[] = []
    const calls: { role: string; prompt: string }[] = []
    let bikeRepairCalls = 0
    let rampRepairCalls = 0

    const request: VideoProducerRequest = async (role, prompt) => {
      calls.push({ role, prompt })
      // Initial batch call for ['bike', 'ramp'] (built-in 'mascot' is reused automatically)
      if (calls.length === 1) {
        expect(prompt).toContain('"requestedIds":["bike","ramp"]')
        expect(prompt).not.toContain('"requestedIds":["mascot"')
        return JSON.stringify([
          {
            id: 'bike',
            label: 'Commuter Bicycle',
            parts: ['wheel'],
            code: 'const r = Math.random(); const root = new THREE.Group(); return { root, parts: { wheel: root } };'
          },
          {
            id: 'ramp',
            label: 'Test Ramp',
            parts: ['deck'],
            code: 'fetch("https://evil.example/a"); return { root: new THREE.Group(), parts: { deck: new THREE.Group() } };'
          }
        ])
      }
      if (prompt.includes('Repair asset "bike"')) {
        bikeRepairCalls += 1
        expect(prompt).toContain('Math.random')
        return JSON.stringify({
          id: 'bike',
          label: 'Commuter Bicycle',
          parts: ['wheel'],
          code: validBikeCode
        })
      }
      if (prompt.includes('Repair asset "ramp"')) {
        rampRepairCalls += 1
        return JSON.stringify({
          id: 'ramp',
          label: 'Test Ramp',
          parts: ['deck'],
          code: 'window.location.href = "/"; return { root: new THREE.Group(), parts: {} };'
        })
      }
      // Single-asset procedural JSON fallback call from designProducerAssets
      expect(prompt).toContain('"requestedIds":["ramp"]')
      return JSON.stringify([
        {
          id: 'ramp',
          label: 'Test Ramp',
          components: [
            {
              id: 'deck',
              shape: 'box',
              size: [2.4, 0.2, 1.2],
              material: { color: '#64748b', preset: 'matte' }
            }
          ]
        }
      ])
    }

    const result = await designCodeAssetsWithFallback({
      request,
      plan: samplePlan,
      signal: new AbortController().signal,
      onLog: (line) => logs.push(line)
    })

    expect(bikeRepairCalls).toBe(1)
    expect(rampRepairCalls).toBe(2)
    expect(logs).toContain(
      '[assets] "ramp" fell back to procedural JSON after code validation failed'
    )
    expect(result).toHaveLength(3)
    expect(result[0]).toMatchObject({ mode: 'json-fallback', asset: { id: 'mascot' } })
    expect(result[1]).toEqual({
      mode: 'code',
      id: 'bike',
      label: 'Commuter Bicycle',
      parts: ['wheel'],
      code: validBikeCode
    })
    expect(result[2]).toMatchObject({
      mode: 'json-fallback',
      asset: { id: 'ramp', label: 'Test Ramp' }
    })
  })

  it('revises a code asset via the revision role with 1 retry on sandbox violation', async () => {
    const initialAsset: GeneratedCodeAsset = {
      mode: 'code',
      id: 'bike',
      label: 'Commuter Bicycle',
      parts: ['wheel'],
      code: validBikeCode
    }
    const revisedCode = `
const root = new THREE.Group();
const wheel = kit.ring(0.5, 0.07, kit.mat('#0f172a', { preset: 'rubber' }));
const hub = kit.coin(0.08, 0.08, kit.mat('#94a3b8', { preset: 'metal' }));
wheel.add(hub);
root.add(wheel);
kit.groundObject(root, 0);
return { root, parts: { wheel, hub } };
`.trim()

    let attempt = 0
    const request: VideoProducerRequest = async (role, prompt) => {
      expect(role).toBe('revision')
      expect(prompt).toContain('hub is missing from wheel')
      attempt += 1
      if (attempt === 1) {
        return JSON.stringify({
          id: 'bike',
          label: 'Commuter Bicycle',
          parts: ['wheel', 'hub'],
          code: 'const x = window.innerWidth; return { root: new THREE.Group(), parts: {} };'
        })
      }
      expect(prompt).toContain('Forbidden identifier "window"')
      return JSON.stringify({
        id: 'bike',
        label: 'Commuter Bicycle v2',
        parts: ['wheel', 'hub'],
        code: revisedCode
      })
    }

    const updated = await reviseCodeAsset({
      request,
      asset: initialAsset,
      plan: samplePlan,
      errorDetail: 'hub is missing from wheel',
      signal: new AbortController().signal
    })

    expect(attempt).toBe(2)
    expect(updated).toEqual({
      mode: 'code',
      id: 'bike',
      label: 'Commuter Bicycle v2',
      parts: ['wheel', 'hub'],
      code: revisedCode
    })
  })

  it('writes sandboxed ES modules to assets/models/<id>.js and rejects duplicates before writing', async () => {
    const staged = await mkdtemp(join(tmpdir(), 'orca-code-asset-'))
    directories.push(staged)
    const bikeAsset: GeneratedCodeAsset = {
      mode: 'code',
      id: 'bike',
      label: 'Commuter Bicycle',
      parts: ['wheel'],
      code: validBikeCode
    }

    const paths = await writeGeneratedCodeAssets(staged, [bikeAsset])
    expect(paths).toEqual(['assets/models/bike.js'])
    const written = await readFile(join(staged, 'assets', 'models', 'bike.js'), 'utf8')
    expect(written).toContain("'use strict';")
    expect(written).toContain('export function createAsset(THREE, kit)')
    expect(written).toContain('const window = undefined;')
    expect(written).toContain('kit.ring(0.45, 0.06')

    await expect(writeGeneratedCodeAssets(staged, [bikeAsset, bikeAsset])).rejects.toThrow(
      /duplicate/i
    )
  })
})
