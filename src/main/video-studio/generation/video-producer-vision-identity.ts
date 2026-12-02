import { createHash } from 'node:crypto'
import { RepairModelSchema, type RepairModel } from '../repair/video-studio-repair-provider'
// The caller binds this fingerprint to the current project's explicitly opted-in generation request.
export function creativeVisionIdentity(model: RepairModel): string {
  const parsed = RepairModelSchema.safeParse(model)
  if (!parsed.success) {
    return ''
  }
  const { id, endpoint, apiKeyEnv } = parsed.data
  return createHash('sha256')
    .update(JSON.stringify(['video-studio-vision-v1', endpoint, id, apiKeyEnv]))
    .digest('hex')
}
