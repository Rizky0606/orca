import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { VideoStudioLockCoordinator } from '../video-studio-locks'
import { sha256Bytes } from '../video-studio-tx-journal'
import { readProjectRegistryForMutation } from '../assets/project-asset-registry'
import { VideoStudioTransactionCoordinator } from '../video-studio-transactions'
import { importMotionPackage } from './motion-package-import'

const roots: string[] = []
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })))
})

it('maps only hashed media and input presets from an OpenMotion 0.2 package', async () => {
  const projectDir = await mkdtemp(join(tmpdir(), 'orca-openmotion-mapping-'))
  roots.push(projectDir)
  const source = join(projectDir, 'incoming')
  await mkdir(join(source, 'elements'), { recursive: true })
  await mkdir(join(source, 'presets'))
  await mkdir(join(source, 'instructions'))
  const inventory = [
    [
      'instructions/MOTION.md',
      'motion',
      [
        '## Design',
        '[Design][authoritative]',
        '[authoritative]: ../DESIGN.md#palette',
        '## Materials',
        '![Accent](../elements/%61ccent.svg)',
        '[Unlisted](../elements/unlisted.svg)',
        '[Escape](../../outside.svg)',
        '[External](https://example.com/example)',
        '`[Code](../ignored.md)`'
      ].join('\n\n')
    ],
    ['DESIGN.md', 'design', '# Design'],
    ['LICENSE', 'license', 'MIT'],
    ['elements/accent.svg', 'asset', '<svg xmlns="http://www.w3.org/2000/svg"/>'],
    ['presets/intro.json', 'preset', '{"headline":"Intro"}']
  ] as const
  for (const [path, , content] of inventory) {
    await writeFile(join(source, path), content)
  }
  await writeFile(join(source, 'elements', 'unlisted.svg'), '<svg/>')
  await writeFile(
    join(source, 'motion-package.json'),
    JSON.stringify({
      specVersion: '0.2',
      name: 'product-story',
      version: '0.1.0',
      license: 'MIT',
      licenseFile: 'LICENSE',
      motion: 'instructions/MOTION.md',
      design: { path: 'DESIGN.md', format: 'design-md' },
      dependencies: [],
      files: inventory.map(([path, role, content]) => ({
        path,
        role,
        sha256: sha256Bytes(content),
        ...(role === 'asset' ? { license: 'CC-BY-4.0', source: 'https://example.com/asset' } : {})
      }))
    })
  )
  const locks = new VideoStudioLockCoordinator()
  const run = () =>
    importMotionPackage({
      projectDir,
      projectId: 'project',
      sourcePath: 'incoming',
      locks,
      tx: new VideoStudioTransactionCoordinator(locks)
    })
  const result = await run()
  expect(result.presetPaths).toEqual(['presets/intro.json'])
  expect(result.referenceAnalysis).toEqual({
    documentsScanned: 2,
    documentsSkipped: 0,
    bundledLinks: 2,
    externalLinks: 1,
    issueCount: 2,
    issues: [
      {
        kind: 'not-in-inventory',
        document: 'instructions/MOTION.md',
        target: '../elements/unlisted.svg'
      },
      { kind: 'outside-package', document: 'instructions/MOTION.md', target: '../../outside.svg' }
    ]
  })
  expect(result.assetIds).toHaveLength(1)
  const registry = await readProjectRegistryForMutation(projectDir)
  expect(registry.doc.assets).toMatchObject([
    {
      id: result.assetIds[0],
      format: 'svg',
      provenance: { source: 'imported', originUrl: 'https://example.com/asset' },
      license: { spdx: 'CC-BY-4.0' }
    }
  ])
  expect(
    await readFile(join(projectDir, registry.doc.assets[0]!.states.default!.file), 'utf8')
  ).toBe(inventory[3][2])
  await expect(run()).resolves.toEqual(result)
  expect((await readProjectRegistryForMutation(projectDir)).sha256).toBe(registry.sha256)
})

it('snapshots only verified package bytes and refuses to overwrite a changed snapshot', async () => {
  const projectDir = await mkdtemp(join(tmpdir(), 'orca-openmotion-'))
  roots.push(projectDir)
  const source = join(projectDir, 'incoming')
  await mkdir(source)
  const entry = '<script>throw new Error("import must only copy bytes")</script>'
  const manifest = {
    name: 'test-pack',
    version: '0.2.0',
    license: 'MIT',
    entry: 'index.html',
    hashedInventory: { 'index.html': sha256Bytes(entry) }
  }
  const writeManifest = async (inventory: Record<string, string>) =>
    writeFile(
      join(source, 'motion-package.json'),
      JSON.stringify({ ...manifest, hashedInventory: inventory })
    )
  const locks = new VideoStudioLockCoordinator()
  const run = () =>
    importMotionPackage({
      projectDir,
      projectId: 'project',
      sourcePath: 'incoming',
      locks,
      tx: new VideoStudioTransactionCoordinator(locks)
    })
  await writeFile(join(source, 'index.html'), entry)
  await writeFile(join(source, 'unlisted.html'), 'not included in the manifest')
  await writeFile(join(projectDir, 'outside.html'), entry)
  await writeManifest({ ...manifest.hashedInventory, '../outside.html': sha256Bytes(entry) })
  await expect(run()).rejects.toThrow('video_studio_invalid_path')
  await writeManifest({ 'index.html': '0'.repeat(64) })
  await expect(run()).rejects.toThrow('video_studio_motion_package_hash_mismatch')
  await expect(readFile(join(projectDir, '.orca', 'tx.log'))).rejects.toMatchObject({
    code: 'ENOENT'
  })

  await writeManifest(manifest.hashedInventory)
  const result = await run()
  const snapshotEntry = join(projectDir, result.snapshotPath, 'index.html')
  expect(await readFile(snapshotEntry, 'utf8')).toBe(entry)
  await expect(
    readFile(join(projectDir, result.snapshotPath, 'unlisted.html'))
  ).rejects.toMatchObject({
    code: 'ENOENT'
  })
  await expect(run()).resolves.toEqual(result)
  await writeFile(snapshotEntry, 'locally changed')
  await expect(run()).rejects.toThrow('video_studio_file_conflict')
  expect(await readFile(snapshotEntry, 'utf8')).toBe('locally changed')
})
