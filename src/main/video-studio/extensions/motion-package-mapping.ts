import { posix } from 'node:path'
import type { MasterAssetRecord } from '../../../shared/video-studio/video-studio-asset-contract'
import {
  defaultAssetStatePath,
  MAX_IMPORT_STATE_BYTES,
  safeJsonParse
} from '../assets/asset-path-containment'
import { sha256Bytes } from '../video-studio-tx-journal'
import type { readMotionPackageManifest } from './motion-package-contract'

export function mapMotionPackageFiles(
  manifest: ReturnType<typeof readMotionPackageManifest>,
  files: ReadonlyMap<string, Buffer>,
  packageHash: string
) {
  const assets: MasterAssetRecord[] = []
  const assetFiles: { relativePath: string; bytes: Buffer }[] = []
  const presetPaths: string[] = []
  const createdAt = Date.now()
  for (const { path, role, sha256, license, source } of manifest.inventory) {
    const bytes = files.get(path)!
    const format = posix.extname(path).slice(1).toLowerCase()
    if (role === 'preset' && format === 'json') {
      const data = safeJsonParse(bytes.toString('utf8').replace(/^\uFEFF/, ''))
      if (data && typeof data === 'object' && !Array.isArray(data)) {
        presetPaths.push(path)
      }
    }
    if (
      (role !== 'asset' && role !== 'material') ||
      (format !== 'svg' && format !== 'png' && format !== 'webp') ||
      bytes.length === 0 ||
      bytes.length > MAX_IMPORT_STATE_BYTES
    ) {
      continue
    }
    const id = `openmotion-${sha256Bytes(`${packageHash}\0${path}`)}`
    const relativePath = defaultAssetStatePath(id, 'graphic', 'default', format)
    assets.push({
      id,
      schemaVersion: 1,
      version: 1,
      name: `${manifest.name} · ${posix.basename(path)}`,
      type: 'graphic',
      format,
      tags: ['openmotion'],
      defaultState: 'default',
      states: { default: { file: relativePath, sha256: sha256.toLowerCase() } },
      components: [],
      supportedEngines: ['hyperframes'],
      dependencies: [],
      provenance: { source: 'imported', ...(source ? { originUrl: source } : {}) },
      license: { spdx: license ?? manifest.license },
      consistency: { lockGeometry: true, lockProportions: true, lockMaterials: true },
      createdAt,
      updatedAt: createdAt
    })
    assetFiles.push({ relativePath, bytes })
  }
  return { assets, assetFiles, presetPaths }
}
