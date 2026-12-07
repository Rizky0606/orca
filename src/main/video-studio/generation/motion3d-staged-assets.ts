import { rm } from 'node:fs/promises'
import { resolveContainedPath } from '../video-studio-path-containment'
import {
  generatedCodeAssetPath,
  type GeneratedCodeAsset,
  type GeneratedMotionAsset
} from './motion3d-asset-coder'
import type { GeneratedVideoAsset } from './motion3d-assets'
import { writeGeneratedCodeAssets, writeGeneratedVideoAssets } from './write-motion3d-assets'

export function splitMotionAssets(
  assets: readonly GeneratedMotionAsset[],
  fallbackAssets: readonly GeneratedVideoAsset[] = []
): {
  codeAssets: GeneratedCodeAsset[]
  jsonAssets: GeneratedVideoAsset[]
  codeAssetIds: string[]
} {
  const codeMap = new Map<string, GeneratedCodeAsset>()
  const jsonMap = new Map<string, GeneratedVideoAsset>()
  for (const item of assets) {
    if (item.mode === 'code') {
      codeMap.set(item.id, item)
    } else {
      jsonMap.set(item.asset.id, item.asset)
    }
  }
  for (const item of fallbackAssets) {
    if (!jsonMap.has(item.id)) {
      jsonMap.set(item.id, item)
    }
  }
  const codeAssets = [...codeMap.values()]
  return {
    codeAssets,
    jsonAssets: [...jsonMap.values()],
    codeAssetIds: codeAssets.map(({ id }) => id)
  }
}

export async function writeAllStagedAssets(
  staged: string,
  codeAssets: readonly GeneratedCodeAsset[],
  jsonAssets: readonly GeneratedVideoAsset[]
): Promise<string[]> {
  const codeFiles = await writeGeneratedCodeAssets(staged, codeAssets)
  const jsonFiles = await writeGeneratedVideoAssets(staged, jsonAssets)
  const codeIds = new Set(codeAssets.map(({ id }) => id))
  await Promise.all(
    jsonAssets
      .filter(({ id }) => !codeIds.has(id))
      .map(async ({ id }) => {
        const stalePath = await resolveContainedPath(staged, generatedCodeAssetPath(id))
        await rm(stalePath, { force: true })
      })
  )
  return [...new Set([...codeFiles, ...jsonFiles])]
}
