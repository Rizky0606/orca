import { lstat, open } from 'node:fs/promises'
import { join } from 'node:path'
import { isPluginRepositoryPath } from '../../../shared/plugins/installation/plugin-path-safety'
import { resolveContainedPath } from '../video-studio-path-containment'
import { readErrorCode } from '../video-studio-tx-journal'
import { readMotionPackageManifest } from './motion-package-contract'

export { MOTION_PACKAGE_MAX_BYTES } from '../../../shared/video-studio/video-studio-style-rpc-contract'
export const MOTION_PACKAGE_MANIFEST_NAME = 'motion-package.json'
export const MOTION_PACKAGE_MANIFEST_BYTES = 256 * 1024
export const MOTION_PACKAGE_INVALID = 'video_studio_motion_package_invalid'

export function motionPackageSnapshotPath(packageId: string): string {
  return `extensions/openmotion/${packageId}`
}

export function assertPackagePath(path: string): void {
  if (path.length > 512 || !isPluginRepositoryPath(path)) {
    throw new Error('video_studio_invalid_path')
  }
}

export async function resolvePackageFile(directory: string, path: string): Promise<string> {
  assertPackagePath(path)
  const resolved = await resolveContainedPath(directory, path)
  if (resolved !== join(directory, ...path.split('/'))) {
    throw new Error('video_studio_invalid_path')
  }
  return resolved
}

export async function openPackageFile(path: string, limit: number) {
  const info = await lstat(path).catch((error) => {
    if (readErrorCode(error) === 'ENOENT') {
      return null
    }
    throw error
  })
  if (!info) {
    return null
  }
  if (!info.isFile() || info.size > limit) {
    throw new Error(MOTION_PACKAGE_INVALID)
  }
  return { file: await open(path, 'r'), size: info.size }
}

export async function readPackageFile(path: string, limit: number): Promise<Buffer | null> {
  const opened = await openPackageFile(path, limit)
  if (!opened) {
    return null
  }
  const { file, size } = opened
  try {
    const buffer = Buffer.alloc(size + 1)
    let read = 0
    while (read < buffer.length) {
      const chunk = await file.read(buffer, read, buffer.length - read, read)
      if (!chunk.bytesRead) {
        break
      }
      read += chunk.bytesRead
    }
    if (read !== size) {
      throw new Error(MOTION_PACKAGE_INVALID)
    }
    return buffer.subarray(0, read)
  } finally {
    await file.close()
  }
}

export function parsePackageManifest(bytes: Buffer): ReturnType<typeof readMotionPackageManifest> {
  let manifest: unknown
  try {
    manifest = JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/, ''))
  } catch (error) {
    throw new Error(MOTION_PACKAGE_INVALID, { cause: error })
  }
  return readMotionPackageManifest(manifest)
}

export function assertPackageInventory(
  manifest: ReturnType<typeof readMotionPackageManifest>
): void {
  const { inventory, requiredFiles, directories } = manifest
  if (inventory.length > 256) {
    throw new Error(MOTION_PACKAGE_INVALID)
  }
  for (const path of [...requiredFiles, ...directories]) {
    if (path !== undefined) {
      assertPackagePath(path)
    }
  }
  const paths = new Set([MOTION_PACKAGE_MANIFEST_NAME])
  for (const { path } of inventory) {
    assertPackagePath(path)
    const key = path.normalize('NFC').toLowerCase()
    if (paths.has(key)) {
      throw new Error(MOTION_PACKAGE_INVALID)
    }
    paths.add(key)
  }
  const inventoriedPaths = new Set(inventory.map(({ path }) => path))
  if (requiredFiles.some((path) => path !== undefined && !inventoriedPaths.has(path))) {
    throw new Error(MOTION_PACKAGE_INVALID)
  }
}
