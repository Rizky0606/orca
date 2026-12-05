import { readdir, readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { GeneratedVideoAssetSchema, type GeneratedVideoAsset } from './motion3d-assets'

const BUILTIN_PROCEDURAL_ASSETS: readonly GeneratedVideoAsset[] = [
  GeneratedVideoAssetSchema.parse({
    id: 'mascot',
    label: 'Channel Companion Mascot',
    components: [
      { id: 'rig', shape: 'group' },
      {
        id: 'body',
        parentId: 'rig',
        shape: 'capsule',
        size: [0.68, 0.95, 0.56],
        position: [0, 0.55, 0],
        material: { color: '#3b82f6', preset: 'matte' }
      },
      {
        id: 'head',
        parentId: 'rig',
        shape: 'roundedBox',
        size: [0.72, 0.58, 0.62],
        radius: 0.14,
        position: [0, 1.32, 0],
        pivot: [0, -0.22, 0],
        material: { color: '#f8fafc', preset: 'matte' }
      },
      {
        id: 'visor',
        parentId: 'head',
        shape: 'roundedBox',
        size: [0.54, 0.24, 0.1],
        radius: 0.06,
        position: [0, 0.02, 0.29],
        material: { color: '#0f172a', preset: 'glass' }
      },
      {
        id: 'eye-left',
        parentId: 'visor',
        shape: 'sphere',
        size: [0.09, 0.09, 0.06],
        position: [-0.12, 0, 0.04],
        material: { color: '#38bdf8', preset: 'emissive', emissiveIntensity: 1.5 }
      },
      {
        id: 'eye-right',
        parentId: 'visor',
        shape: 'sphere',
        size: [0.09, 0.09, 0.06],
        position: [0.12, 0, 0.04],
        material: { color: '#38bdf8', preset: 'emissive', emissiveIntensity: 1.5 }
      },
      {
        id: 'left-arm',
        parentId: 'rig',
        shape: 'capsule',
        size: [0.16, 0.52, 0.16],
        position: [-0.46, 0.62, 0],
        pivot: [0, 0.18, 0],
        material: { color: '#2563eb', preset: 'rubber' }
      },
      {
        id: 'right-arm',
        parentId: 'rig',
        shape: 'capsule',
        size: [0.16, 0.52, 0.16],
        position: [0.46, 0.62, 0],
        pivot: [0, 0.18, 0],
        material: { color: '#2563eb', preset: 'rubber' }
      }
    ]
  }),
  GeneratedVideoAssetSchema.parse({
    id: 'table',
    label: 'Studio Workbench Table',
    components: [
      { id: 'frame', shape: 'group' },
      {
        id: 'top',
        parentId: 'frame',
        shape: 'roundedBox',
        size: [4.2, 0.16, 2.4],
        radius: 0.04,
        position: [0, 0, 0],
        material: { color: '#d6b98c', preset: 'matte' }
      },
      {
        id: 'leg-fl',
        parentId: 'frame',
        shape: 'cylinder',
        size: [0.12, 1.4, 0.12],
        position: [-1.85, -0.78, 0.95],
        material: { color: '#475569', preset: 'metal' }
      },
      {
        id: 'leg-fr',
        parentId: 'frame',
        shape: 'cylinder',
        size: [0.12, 1.4, 0.12],
        position: [1.85, -0.78, 0.95],
        material: { color: '#475569', preset: 'metal' }
      },
      {
        id: 'leg-bl',
        parentId: 'frame',
        shape: 'cylinder',
        size: [0.12, 1.4, 0.12],
        position: [-1.85, -0.78, -0.95],
        material: { color: '#475569', preset: 'metal' }
      },
      {
        id: 'leg-br',
        parentId: 'frame',
        shape: 'cylinder',
        size: [0.12, 1.4, 0.12],
        position: [1.85, -0.78, -0.95],
        material: { color: '#475569', preset: 'metal' }
      }
    ]
  }),
  GeneratedVideoAssetSchema.parse({
    id: 'cup',
    label: 'Glass Tumbler Cup',
    components: [
      {
        id: 'vessel',
        shape: 'lathe',
        size: [0.75, 0.95, 0.75],
        profile: [
          [0, -0.5],
          [0.36, -0.5],
          [0.44, 0.45],
          [0.46, 0.5],
          [0.4, 0.5],
          [0.33, -0.42],
          [0, -0.42]
        ],
        material: { color: '#e0f2fe', preset: 'glass' }
      }
    ]
  }),
  GeneratedVideoAssetSchema.parse({
    id: 'ball',
    label: 'Rubber Physics Ball',
    components: [
      {
        id: 'sphere',
        shape: 'sphere',
        size: [0.7, 0.7, 0.7],
        material: { color: '#ef4444', preset: 'rubber' }
      }
    ]
  }),
  GeneratedVideoAssetSchema.parse({
    id: 'lamp',
    label: 'Desk Indicator Lamp',
    components: [
      { id: 'lamp-root', shape: 'group' },
      {
        id: 'base',
        parentId: 'lamp-root',
        shape: 'cylinder',
        size: [0.7, 0.12, 0.7],
        position: [0, 0.06, 0],
        material: { color: '#334155', preset: 'metal' }
      },
      {
        id: 'stem',
        parentId: 'lamp-root',
        shape: 'cylinder',
        size: [0.08, 1.1, 0.08],
        position: [0, 0.64, 0],
        material: { color: '#64748b', preset: 'metal' }
      },
      {
        id: 'shade',
        parentId: 'lamp-root',
        shape: 'cone',
        size: [0.72, 0.46, 0.72],
        position: [0, 1.24, 0],
        material: { color: '#f59e0b', preset: 'matte' }
      },
      {
        id: 'bulb',
        parentId: 'lamp-root',
        shape: 'sphere',
        size: [0.24, 0.24, 0.24],
        position: [0, 1.06, 0],
        material: { color: '#fef08a', preset: 'emissive', emissiveIntensity: 1.8 }
      }
    ]
  })
]

export const BUILTIN_PROCEDURAL_ASSET_IDS = BUILTIN_PROCEDURAL_ASSETS.map((asset) => asset.id)

async function loadLibraryDir(directory: string, target: Map<string, GeneratedVideoAsset>) {
  const entries = await readdir(directory, { withFileTypes: true }).catch(() => [])
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith('.json')) {
      continue
    }
    const raw = await readFile(join(directory, entry.name), 'utf8').catch(() => null)
    if (!raw) {
      continue
    }
    try {
      const parsed = GeneratedVideoAssetSchema.safeParse(JSON.parse(raw))
      if (parsed.success) {
        target.set(parsed.data.id, parsed.data)
      }
    } catch {
      continue
    }
  }
}

export async function loadProceduralAssetLibrary(
  projectDir?: string
): Promise<Map<string, GeneratedVideoAsset>> {
  const library = new Map<string, GeneratedVideoAsset>(
    BUILTIN_PROCEDURAL_ASSETS.map((asset) => [asset.id, asset])
  )
  const dirs = [
    process.env.ORCA_VIDEO_STUDIO_ASSET_LIBRARY?.trim(),
    projectDir ? join(dirname(projectDir), 'library') : undefined,
    projectDir ? join(projectDir, 'library') : undefined
  ].filter((entry): entry is string => Boolean(entry))

  for (const dir of dirs) {
    await loadLibraryDir(dir, library)
  }
  return library
}
