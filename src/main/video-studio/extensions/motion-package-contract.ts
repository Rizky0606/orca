import * as z from 'zod'
import type { MasterAssetRecord } from '../../../shared/video-studio/video-studio-asset-contract'
import type { StyleProfile } from '../../../shared/video-studio/video-studio-style-contract'

export const MotionPackageManifestSchema = z.object({
  name: z.string().trim().min(1),
  version: z.string().trim().min(1),
  license: z.string().trim().min(1),
  entry: z.string().trim().min(1),
  dependencies: z.record(z.string(), z.string()).default({}),
  hashedInventory: z.record(z.string(), z.string().regex(/^[a-f0-9]{64}$/i)).default({}),
  inputsSchemaPath: z.string().trim().min(1).optional(),
  elementsDir: z.string().trim().min(1).optional(),
  materialsDir: z.string().trim().min(1).optional(),
  presetsDir: z.string().trim().min(1).optional()
})
export type MotionPackageManifest = z.infer<typeof MotionPackageManifestSchema>

const path = z.string().trim().min(1)
const inventoryFile = z.object({
  path,
  role: path,
  sha256: z.string().regex(/^[a-f0-9]{64}$/i),
  license: z.string().trim().min(1).optional(),
  source: z.url({ protocol: /^https$/ }).optional()
})
const portableManifest = z.object({
  specVersion: z.literal('0.2'),
  name: path,
  version: path,
  license: path,
  licenseFile: path,
  motion: path,
  design: z.object({ path }),
  skill: path.optional(),
  inputs: path.optional(),
  extends: z.array(path).default([]),
  files: z.array(inventoryFile)
})

type ImportManifest = {
  name: string
  version: string
  license: string
  inventory: z.infer<typeof inventoryFile>[]
  requiredFiles: (string | undefined)[]
  directories: (string | undefined)[]
  designReference?: { motion: string; design: string }
}

export function readMotionPackageManifest(raw: unknown): ImportManifest {
  if (typeof raw === 'object' && raw !== null && 'specVersion' in raw) {
    const parsed = portableManifest.safeParse(raw)
    if (!parsed.success) {
      throw new Error('video_studio_motion_package_invalid')
    }
    const { name, version, license, files, motion, design, licenseFile, inputs, skill } =
      parsed.data
    const required = [
      [motion, 'motion'],
      [design.path, 'design'],
      [licenseFile, 'license'],
      [inputs, 'inputs'],
      [skill, 'skill'],
      ...parsed.data.extends.map((path) => [path, 'reference'])
    ]
    const rolesByPath = new Map(files.map(({ path, role }) => [path, role]))
    if (required.some(([path, role]) => path !== undefined && rolesByPath.get(path) !== role)) {
      throw new Error('video_studio_motion_package_invalid')
    }
    return {
      name,
      version,
      license,
      inventory: files,
      requiredFiles: required.map(([path]) => path),
      directories: [],
      designReference: { motion, design: design.path }
    }
  }
  const parsed = MotionPackageManifestSchema.safeParse(raw)
  if (!parsed.success) {
    throw new Error('video_studio_motion_package_invalid')
  }
  const { name, version, license, entry, inputsSchemaPath, elementsDir, materialsDir, presetsDir } =
    parsed.data
  return {
    name,
    version,
    license,
    inventory: Object.entries(parsed.data.hashedInventory).map(([path, sha256]) => ({
      path,
      sha256,
      role: path.startsWith('previews/')
        ? 'preview'
        : presetsDir && path.startsWith(`${presetsDir}/`)
          ? 'preset'
          : elementsDir && path.startsWith(`${elementsDir}/`)
            ? 'asset'
            : materialsDir && path.startsWith(`${materialsDir}/`)
              ? 'material'
              : 'other'
    })),
    requiredFiles: [entry, inputsSchemaPath],
    directories: [elementsDir, materialsDir, presetsDir]
  }
}

export type MotionPackageInspection = {
  manifest: MotionPackageManifest
  valid: boolean
  errors: string[]
}

export type MotionPackageMappingResult = {
  styleProfilePatch?: Partial<StyleProfile>
  assets: MasterAssetRecord[]
  warnings: string[]
}

export type MotionPackageAdapter = {
  inspectPackage(packageDir: string): Promise<MotionPackageInspection>
  validateManifest(rawManifest: unknown): {
    valid: boolean
    manifest?: MotionPackageManifest
    errors: string[]
  }
  mapToStyleAndAssets(
    packageDir: string,
    manifest: MotionPackageManifest
  ): Promise<MotionPackageMappingResult>
}
