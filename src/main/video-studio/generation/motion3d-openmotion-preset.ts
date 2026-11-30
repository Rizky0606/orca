import {
  assertPackageInventory,
  assertPackagePath,
  MOTION_PACKAGE_INVALID,
  MOTION_PACKAGE_MANIFEST_BYTES,
  MOTION_PACKAGE_MANIFEST_NAME,
  MOTION_PACKAGE_MAX_BYTES,
  motionPackageSnapshotPath,
  parsePackageManifest,
  readPackageFile,
  resolvePackageFile
} from '../extensions/motion-package-files'
import { mapMotionPackageFiles } from '../extensions/motion-package-mapping'
import {
  motion3dOpenMotionPresetEntries,
  MOTION_3D_PRESET_MAX_BYTES,
  readMotion3dOpenMotionData,
  type Motion3dOpenMotionData
} from '../extensions/motion-package-preset-data'
import { canonicalRealpath } from '../video-studio-path-containment'
import { sha256Bytes } from '../video-studio-tx-journal'

const snapshotPresetPath = /^extensions\/openmotion\/([a-f0-9]{64})\/(.+)$/

export type Motion3dOpenMotionPreset = { path: string } & Motion3dOpenMotionData

export async function readMotion3dOpenMotionPreset(projectDir: string, path: unknown) {
  const match = typeof path === 'string' ? snapshotPresetPath.exec(path) : null
  if (!match || typeof path !== 'string') {
    throw new Error(MOTION_PACKAGE_INVALID)
  }
  const [, packageSha256, presetPath] = match
  assertPackagePath(presetPath)
  const projectRoot = await canonicalRealpath(projectDir)
  const snapshot = motionPackageSnapshotPath(packageSha256)
  const readSnapshotFile = async (path: string, limit: number) => {
    const file = await readPackageFile(
      await resolvePackageFile(projectRoot, `${snapshot}/${path}`),
      limit
    )
    if (!file) {
      throw new Error(MOTION_PACKAGE_INVALID)
    }
    return file
  }
  const manifestBytes = await readSnapshotFile(
    MOTION_PACKAGE_MANIFEST_NAME,
    MOTION_PACKAGE_MANIFEST_BYTES
  )
  if (sha256Bytes(manifestBytes) !== packageSha256) {
    throw new Error(MOTION_PACKAGE_INVALID)
  }
  const manifest = parsePackageManifest(manifestBytes)
  assertPackageInventory(manifest)
  if (!motion3dOpenMotionPresetEntries(manifest).some((file) => file.path === presetPath)) {
    throw new Error(MOTION_PACKAGE_INVALID)
  }
  const files = new Map([[MOTION_PACKAGE_MANIFEST_NAME, manifestBytes]])
  let remaining = MOTION_PACKAGE_MAX_BYTES - manifestBytes.length
  for (const { path, sha256 } of manifest.inventory) {
    const bytes = await readSnapshotFile(
      path,
      path === presetPath ? Math.min(remaining, MOTION_3D_PRESET_MAX_BYTES) : remaining
    )
    if (sha256Bytes(bytes) !== sha256.toLowerCase()) {
      throw new Error(MOTION_PACKAGE_INVALID)
    }
    files.set(path, bytes)
    remaining -= bytes.length
  }
  const data = readMotion3dOpenMotionData(files.get(presetPath)!)
  if (!data) {
    throw new Error(MOTION_PACKAGE_INVALID)
  }
  const preset: Motion3dOpenMotionPreset = { path, ...data }
  const { assets, assetFiles } = mapMotionPackageFiles(manifest, files, packageSha256)
  return { preset, snapshot, files, assets, assetFiles }
}
