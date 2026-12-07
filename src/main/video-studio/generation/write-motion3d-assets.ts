import { mkdir, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import type { MasterAssetRecord } from '../../../shared/video-studio/video-studio-asset-contract'
import { readProjectRegistryForMutation } from '../assets/project-asset-registry'
import {
  ASSET_REGISTRY_RELATIVE_PATH,
  collectAssetFilePaths,
  toComparableRelativePath
} from '../assets/video-studio-asset-invariants'
import { resolveContainedPath } from '../video-studio-path-containment'
import { readFileWithSha256, sha256Bytes } from '../video-studio-tx-journal'
import {
  GeneratedCodeAssetSchema,
  generatedCodeAssetPath,
  type GeneratedCodeAsset
} from './motion3d-asset-coder'
import { assetIndex, generatedVideoAssetPath, type GeneratedVideoAsset } from './motion3d-assets'
import { emitSandboxedAssetModule } from './motion3d-code-sandbox'
export async function writeGeneratedVideoAssets(
  staged: string,
  assets: readonly GeneratedVideoAsset[]
): Promise<string[]> {
  const indexed = assetIndex(assets)
  if (indexed.size === 0) {
    return []
  }
  const { doc } = await readProjectRegistryForMutation(staged)
  const records = new Map(doc.assets.map((record) => [record.id, record]))
  const idsByPath = new Map<string, Set<string>>()
  for (const record of doc.assets) {
    for (const path of collectAssetFilePaths(record)) {
      const key = toComparableRelativePath(path)
      const ids = idsByPath.get(key) ?? new Set<string>()
      ids.add(record.id)
      idsByPath.set(key, ids)
    }
  }
  const now = Date.now()
  const files: { absolute: string; content: string; exists: boolean }[] = []
  for (const asset of indexed.values()) {
    const path = generatedVideoAssetPath(asset.id)
    const previous = records.get(asset.id)
    const previousSha = previous?.states.default?.sha256
    const owned =
      previous?.format === 'procedural-json' &&
      previous.provenance.source === 'generated' &&
      previous.defaultState === 'default' &&
      previous.states.default?.file === path &&
      Object.keys(previous.states).length === 1 &&
      previousSha
    const collisions = idsByPath.get(toComparableRelativePath(path))
    if ((previous && !owned) || (collisions && (!owned || collisions.size !== 1))) {
      throw new Error(`Generated asset "${asset.id}" conflicts with the existing registry`)
    }
    const absolute = await resolveContainedPath(staged, path)
    const disk = await readFileWithSha256(absolute)
    if (disk.exists && (!owned || disk.sha256 !== previousSha)) {
      throw new Error(`Generated asset file "${path}" already exists or has changed`)
    }
    const content = `${JSON.stringify(asset, null, 2)}\n`
    const sha256 = sha256Bytes(content)
    if (disk.sha256 !== sha256) {
      files.push({ absolute, content, exists: disk.exists })
    }
    if (owned && previousSha === sha256) {
      continue
    }
    const record: MasterAssetRecord = {
      id: asset.id,
      schemaVersion: 1,
      version: (previous?.version ?? 0) + 1,
      name: asset.label,
      type: 'model3d',
      format: 'procedural-json',
      tags: [],
      defaultState: 'default',
      states: { default: { file: path, format: 'procedural-json', sha256 } },
      components: asset.components.map((component) => ({
        id: component.id,
        parentComponentId: component.parentId,
        animatable: true,
        ...(component.pivot
          ? { pivot: { x: component.pivot[0], y: component.pivot[1], z: component.pivot[2] } }
          : {}),
        allowedTransforms: [
          'translate',
          'rotate',
          'scale',
          ...(component.shape === 'group' ? [] : ['opacity' as const]),
          ...(component.shape === 'sheet' ? ['morph' as const] : [])
        ]
      })),
      supportedEngines: ['hyperframes'],
      dependencies: [],
      provenance: { source: 'generated' },
      consistency: { lockGeometry: true, lockProportions: true, lockMaterials: true },
      createdAt: previous?.createdAt ?? now,
      updatedAt: now
    }
    records.set(asset.id, record)
  }
  const registry = await resolveContainedPath(staged, ASSET_REGISTRY_RELATIVE_PATH)
  for (const { absolute, content, exists } of files) {
    await mkdir(dirname(absolute), { recursive: true })
    await writeFile(absolute, content, { flag: exists ? 'w' : 'wx' })
  }
  await mkdir(dirname(registry), { recursive: true })
  await writeFile(
    registry,
    `${JSON.stringify({ ...doc, assets: [...records.values()] }, null, 2)}\n`
  )
  return [ASSET_REGISTRY_RELATIVE_PATH, ...Array.from(indexed.keys(), generatedVideoAssetPath)]
}

export async function writeGeneratedCodeAssets(
  staged: string,
  assets: readonly GeneratedCodeAsset[]
): Promise<string[]> {
  if (assets.length === 0) {
    return []
  }
  if (assets.length > 32) {
    throw new Error('A generation can contain at most 32 code assets')
  }
  const seenIds = new Set<string>()
  const prepared: { relativePath: string; absolute: string; content: string }[] = []
  for (const raw of assets) {
    const asset = GeneratedCodeAssetSchema.parse(raw)
    if (seenIds.has(asset.id)) {
      throw new Error(`Duplicate generated code asset ID "${asset.id}"`)
    }
    seenIds.add(asset.id)
    const relativePath = generatedCodeAssetPath(asset.id)
    const content = emitSandboxedAssetModule(asset.id, asset.code)
    const absolute = await resolveContainedPath(staged, relativePath)
    prepared.push({ relativePath, absolute, content })
  }
  for (const { absolute, content } of prepared) {
    await mkdir(dirname(absolute), { recursive: true })
    await writeFile(absolute, content, 'utf8')
  }
  return prepared.map(({ relativePath }) => relativePath)
}
