import { posix } from 'node:path'
import * as z from 'zod'
import { safeJsonParse } from '../assets/asset-path-containment'
import type { readMotionPackageManifest } from './motion-package-contract'

export const MOTION_3D_PRESET_MAX_BYTES = 16 * 1024

const Motion3dOpenMotionPresetSchema = z.strictObject({
  orcaMotion3d: z.strictObject({
    cameraSweepDegrees: z.number().min(0).max(90).optional(),
    motionSpeed: z.number().min(0.25).max(2).optional()
  })
})

export type Motion3dOpenMotionData = z.infer<typeof Motion3dOpenMotionPresetSchema>['orcaMotion3d']

export function readMotion3dOpenMotionData(bytes: Buffer): Motion3dOpenMotionData | null {
  if (bytes.length > MOTION_3D_PRESET_MAX_BYTES) {
    return null
  }
  const parsed = Motion3dOpenMotionPresetSchema.safeParse(
    safeJsonParse(bytes.toString('utf8').replace(/^\uFEFF/, ''))
  )
  if (!parsed.success) {
    return null
  }
  const { cameraSweepDegrees, motionSpeed } = parsed.data.orcaMotion3d
  return cameraSweepDegrees !== undefined || motionSpeed !== undefined
    ? parsed.data.orcaMotion3d
    : null
}

export function motion3dOpenMotionPresetEntries(
  manifest: ReturnType<typeof readMotionPackageManifest>
) {
  return manifest.inventory.filter(
    ({ role, path }) =>
      posix.extname(path).toLowerCase() === '.json' &&
      (role === 'preset' || (role === 'inputs' && manifest.requiredFiles.includes(path)))
  )
}
