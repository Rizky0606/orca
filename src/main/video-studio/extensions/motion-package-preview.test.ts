import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { sha256Bytes } from '../video-studio-tx-journal'
import { readMotionPackagePreviewChunk } from './motion-package-preview'

it('serves only preview media declared by the imported manifest', async () => {
  const projectDir = await mkdtemp(join(tmpdir(), 'orca-openmotion-preview-'))
  try {
    const png = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a1X0AAAAASUVORK5CYII=',
      'base64'
    )
    const manifest = JSON.stringify({
      name: 'preview-pack',
      version: '0.2.0',
      license: 'MIT',
      entry: 'index.html',
      hashedInventory: {
        'index.html': sha256Bytes('<p>Entry</p>'),
        'previews/example.png': sha256Bytes(png),
        'previews/disguised.png': sha256Bytes('<p>Source</p>'),
        'previews/source.html': sha256Bytes('<p>Source</p>'),
        'asset.png': sha256Bytes(png)
      }
    })
    const packageId = sha256Bytes(manifest)
    const snapshot = join(projectDir, 'extensions', 'openmotion', packageId)
    await mkdir(join(snapshot, 'previews'), { recursive: true })
    await writeFile(join(snapshot, 'motion-package.json'), manifest)
    await writeFile(join(snapshot, 'previews', 'example.png'), png)
    await writeFile(join(snapshot, 'previews', 'disguised.png'), '<p>Source</p>')
    await writeFile(join(snapshot, 'previews', 'source.html'), '<p>Source</p>')
    await writeFile(join(snapshot, 'asset.png'), png)
    const read = (path: string) =>
      readMotionPackagePreviewChunk(projectDir, { packageId, path, offset: 0 })
    const result = await read('previews/example.png')
    expect(result).toMatchObject({
      dataBase64: png.toString('base64'),
      mimeType: 'image/png',
      totalBytes: png.length,
      nextOffset: png.length
    })
    for (const path of [
      'previews/source.html',
      'previews/disguised.png',
      'asset.png',
      'previews/unlisted.png'
    ]) {
      await expect(read(path)).rejects.toThrow('video_studio_motion_package_preview_unavailable')
    }
    await expect(read('../asset.png')).rejects.toThrow('video_studio_invalid_path')
    await writeFile(join(snapshot, 'motion-package.json'), `${manifest}\n`)
    await expect(read('previews/example.png')).rejects.toThrow('video_studio_file_conflict')
  } finally {
    await rm(projectDir, { recursive: true, force: true })
  }
})
