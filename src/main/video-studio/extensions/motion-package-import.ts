import type { VideoStudioImportMotionPackageResult } from '../../../shared/video-studio/video-studio-style-rpc-contract'
import {
  commitProjectAssetRegistry,
  readProjectRegistryForMutation
} from '../assets/project-asset-registry'
import type { VideoStudioLockCoordinator } from '../video-studio-locks'
import { canonicalRealpath, resolveContainedPath } from '../video-studio-path-containment'
import { recoverPendingProjectTransaction } from '../video-studio-tx-recovery'
import { readErrorCode, sha256Bytes } from '../video-studio-tx-journal'
import type {
  TransactionFileOperation,
  VideoStudioTransactionCoordinator
} from '../video-studio-transactions'
import {
  assertPackageInventory,
  assertPackagePath,
  MOTION_PACKAGE_MANIFEST_BYTES as manifestLimit,
  MOTION_PACKAGE_MANIFEST_NAME as manifestName,
  MOTION_PACKAGE_MAX_BYTES as packageLimit,
  motionPackageSnapshotPath,
  parsePackageManifest,
  readPackageFile,
  resolvePackageFile
} from './motion-package-files'
import { mapMotionPackageFiles } from './motion-package-mapping'
import { describeMotionPackagePreviews } from './motion-package-preview'
import {
  motion3dOpenMotionPresetEntries,
  readMotion3dOpenMotionData
} from './motion-package-preset-data'
import { analyzeMotionPackageReferences } from './motion-package-references'

const missingPackage = 'video_studio_motion_package_file_missing'

export async function importMotionPackage(options: {
  projectDir: string
  projectId: string
  sourcePath: string
  tx: VideoStudioTransactionCoordinator
  locks: VideoStudioLockCoordinator
}): Promise<VideoStudioImportMotionPackageResult> {
  const { projectDir, projectId, sourcePath, tx, locks } = options
  assertPackagePath(sourcePath)
  const source = await resolveContainedPath(projectDir, sourcePath)
  const sourceDir = await canonicalRealpath(source).catch((error) => {
    if (readErrorCode(error) === 'ENOENT') {
      throw new Error(missingPackage, { cause: error })
    }
    throw error
  })
  const readSource = async (path: string, limit: number) => {
    const resolved = await resolvePackageFile(sourceDir, path)
    const bytes = await readPackageFile(resolved, limit)
    if (!bytes) {
      throw new Error(missingPackage)
    }
    return bytes
  }
  const manifestBytes = await readSource(manifestName, manifestLimit)
  const manifest = parsePackageManifest(manifestBytes)
  assertPackageInventory(manifest)

  const files = new Map([[manifestName, manifestBytes]])
  let remaining = packageLimit - manifestBytes.length
  for (const { path, sha256 } of manifest.inventory) {
    const bytes = await readSource(path, remaining)
    if (sha256Bytes(bytes) !== sha256.toLowerCase()) {
      throw new Error('video_studio_motion_package_hash_mismatch')
    }
    files.set(path, bytes)
    remaining -= bytes.length
  }

  const packageHash = sha256Bytes(manifestBytes)
  const snapshotPath = motionPackageSnapshotPath(packageHash)
  const mapping = mapMotionPackageFiles(manifest, files, packageHash)
  const referenceAnalysis = analyzeMotionPackageReferences(files, manifest.designReference)
  await locks.withProjectLock(projectId, async () => {
    await recoverPendingProjectTransaction(projectDir)
    const operations: TransactionFileOperation[] = []
    const snapshotFiles = [...files].map(([path, bytes]) => ({
      relativePath: `${snapshotPath}/${path}`,
      bytes
    }))
    for (const { relativePath, bytes } of [...snapshotFiles, ...mapping.assetFiles]) {
      const current = await readPackageFile(
        await resolveContainedPath(projectDir, relativePath),
        packageLimit
      )
      if (!current) {
        operations.push({ relativePath, expectedSha256: null, content: bytes })
      } else if (!current.equals(bytes)) {
        throw new Error('video_studio_file_conflict')
      }
    }
    if (mapping.assets.length) {
      const registry = await readProjectRegistryForMutation(projectDir)
      const existing = new Map(registry.doc.assets.map((asset) => [asset.id, asset]))
      const newAssets = mapping.assets.filter((asset) => !existing.has(asset.id))
      for (const asset of mapping.assets) {
        const prior = existing.get(asset.id)
        if (prior && prior.states.default?.file !== asset.states.default?.file) {
          throw new Error('video_studio_file_conflict')
        }
      }
      if (newAssets.length > 0) {
        await commitProjectAssetRegistry({
          tx,
          projectDir,
          projectId,
          assets: [...registry.doc.assets, ...newAssets],
          expectedRegistrySha256: registry.sha256,
          fileOps: operations
        })
        return
      }
    }
    if (operations.length) {
      await tx.runProjectTransaction({ projectDir, projectId, operations })
    }
  })
  const { name, version, license } = manifest
  const motion3dPresetPaths = motion3dOpenMotionPresetEntries(manifest)
    .filter(({ path }) => readMotion3dOpenMotionData(files.get(path)!))
    .map(({ path }) => path)
  return {
    name,
    version,
    license,
    snapshotPath,
    fileCount: files.size,
    assetIds: mapping.assets.map((asset) => asset.id),
    presetPaths: mapping.presetPaths,
    ...(motion3dPresetPaths.length ? { motion3dPresetPaths } : {}),
    referenceAnalysis,
    previews: describeMotionPackagePreviews(manifest, files)
  }
}
