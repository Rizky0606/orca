import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { inspectProjectAssetRegistry } from '../assets/project-asset-registry'
import {
  GeneratedSceneMotionSchema,
  GeneratedVideoAssetSchema,
  validateGeneratedSceneMotion,
  type GeneratedSceneMotion,
  type GeneratedVideoAsset
} from './motion3d-assets'
import { writeGeneratedVideoAssets } from './write-motion3d-assets'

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
    expect(() =>
      validateGeneratedSceneMotion(
        { ...motion, beats: [{ at: 0.9, action: 'The sheet curls here.' }] },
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
