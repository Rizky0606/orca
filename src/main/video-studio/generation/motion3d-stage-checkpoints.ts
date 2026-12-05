import { createHash, randomUUID } from 'node:crypto'
import { cp, mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import * as z from 'zod'
import {
  MOTION3D_GENERATION_STAGES,
  Motion3dGenerationStageSchema,
  VideoStudioScriptScoreSummarySchema,
  type Motion3dGenerationStage,
  type VideoStudioScriptScoreSummary,
  type VideoStudioStageCheckpointSummary
} from '../../../shared/video-studio/video-studio-generation-contract'
import { stableJsonSerialize } from '../engines/project-input-fingerprint'

export const STAGE_FILE_BY_NAME: Record<Motion3dGenerationStage, string> = {
  generate_reference: '00-reference.json',
  generate_research: '01-research.json',
  generate_analogy: '02-analogy.json',
  generate_script: '03-beats.json',
  generate_idea: '04-idea.json',
  generate_assets: '05-assets.json',
  generate_narration: '06-narration.json',
  generate_motion: '07-motion.json',
  generate_composition: '08-composition.json',
  generate_check: '09-check.json'
}

const StageManifestEntrySchema = z.strictObject({
  stage: Motion3dGenerationStageSchema,
  file: z.string().trim().min(1).max(128),
  inputHash: z.string().regex(/^[0-9a-f]{64}$/),
  schemaVersion: z.number().int().min(1),
  status: z.enum(['ok', 'failed', 'invalidated']),
  updatedAt: z.number().nonnegative(),
  durationMs: z.number().nonnegative().optional(),
  error: z.string().max(500).optional()
})

export const StageManifestSchema = z.strictObject({
  schemaVersion: z.literal(1),
  updatedAt: z.number().nonnegative(),
  stages: z.record(z.string(), StageManifestEntrySchema)
})

export type StageManifestEntry = z.infer<typeof StageManifestEntrySchema>
export type StageManifest = z.infer<typeof StageManifestSchema>

const StageEnvelopeSchema = z.strictObject({
  schemaVersion: z.number().int().min(1),
  stage: Motion3dGenerationStageSchema,
  inputHash: z.string().regex(/^[0-9a-f]{64}$/),
  savedAt: z.number().nonnegative(),
  data: z.unknown()
})

export function computeStageInputHash(input: unknown): string {
  return createHash('sha256').update(stableJsonSerialize(input)).digest('hex')
}

async function atomicWriteJson(targetPath: string, value: unknown): Promise<void> {
  await mkdir(dirname(targetPath), { recursive: true })
  const tempPath = `${targetPath}.${randomUUID()}.tmp`
  await writeFile(tempPath, `${JSON.stringify(value, null, 2)}\n`, 'utf8')
  try {
    await rename(tempPath, targetPath)
  } catch (error) {
    await rm(tempPath, { force: true }).catch(() => {})
    throw error
  }
}

export function stageManifestPath(projectDir: string): string {
  return join(projectDir, 'stages', 'stage-manifest.json')
}

export async function readStageManifest(projectDir: string): Promise<StageManifest | null> {
  const raw = await readFile(stageManifestPath(projectDir), 'utf8').catch(() => null)
  if (!raw) {
    return null
  }
  try {
    const parsed = StageManifestSchema.safeParse(JSON.parse(raw))
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}

export async function hasMotion3dStageCheckpoints(projectDir: string): Promise<boolean> {
  return (await readStageManifest(projectDir)) !== null
}

export function summarizeStageManifest(
  manifest: StageManifest | null
): VideoStudioStageCheckpointSummary[] | undefined {
  if (!manifest) {
    return undefined
  }
  return MOTION3D_GENERATION_STAGES.filter(
    (stage) => stage !== 'generate_reference' || Boolean(manifest.stages[stage])
  ).map((stage) => {
    const entry = manifest.stages[stage]
    if (!entry) {
      return { stage, status: 'pending' }
    }
    return {
      stage,
      status: entry.status,
      updatedAt: entry.updatedAt,
      ...(entry.durationMs !== undefined ? { durationMs: entry.durationMs } : {}),
      ...(entry.error ? { error: entry.error } : {})
    }
  })
}

export async function readScriptScoreFromCheckpoints(
  projectDir: string
): Promise<VideoStudioScriptScoreSummary | undefined> {
  const manifest = await readStageManifest(projectDir)
  const entry = manifest?.stages.generate_script
  if (!entry) {
    return undefined
  }
  const raw = await readFile(join(projectDir, 'stages', entry.file), 'utf8').catch(() => null)
  if (!raw) {
    return undefined
  }
  try {
    const envelope = StageEnvelopeSchema.safeParse(JSON.parse(raw))
    if (
      !envelope.success ||
      typeof envelope.data.data !== 'object' ||
      envelope.data.data === null
    ) {
      return undefined
    }
    const payload = envelope.data.data as {
      review?: { average?: unknown; passed?: unknown }
      rounds?: unknown
      script?: { style?: unknown }
    }
    const parsed = VideoStudioScriptScoreSummarySchema.safeParse({
      average: payload.review?.average,
      passed: payload.review?.passed,
      rounds: payload.rounds,
      ...(typeof payload.script?.style === 'string' ? { style: payload.script.style } : {})
    })
    return parsed.success ? parsed.data : undefined
  } catch {
    return undefined
  }
}

export type StageCheckpointStore = {
  readReusable: <T>(
    stage: Motion3dGenerationStage,
    inputHash: string,
    schema: z.ZodType<T>
  ) => Promise<T | null>
  saveSuccess: (
    stage: Motion3dGenerationStage,
    inputHash: string,
    data: unknown,
    durationMs: number
  ) => Promise<void>
  saveFailure: (
    stage: Motion3dGenerationStage,
    inputHash: string,
    error: unknown,
    durationMs: number
  ) => Promise<void>
  copyCheckpointsTo: (targetDir: string) => Promise<void>
  getManifest: () => StageManifest
}

export async function createStageCheckpointStore(
  projectDir: string,
  resumeFromStage?: Motion3dGenerationStage
): Promise<StageCheckpointStore> {
  const existing = await readStageManifest(projectDir)
  const manifest: StageManifest = existing
    ? { schemaVersion: 1, updatedAt: existing.updatedAt, stages: { ...existing.stages } }
    : { schemaVersion: 1, updatedAt: Date.now(), stages: {} }

  const resumeIndex =
    resumeFromStage !== undefined ? MOTION3D_GENERATION_STAGES.indexOf(resumeFromStage) : -1
  let upstreamChanged = false

  if (resumeIndex >= 0) {
    const now = Date.now()
    for (let i = resumeIndex; i < MOTION3D_GENERATION_STAGES.length; i += 1) {
      const stageName = MOTION3D_GENERATION_STAGES[i]!
      const entry = manifest.stages[stageName]
      if (entry && entry.status === 'ok') {
        manifest.stages[stageName] = { ...entry, status: 'invalidated', updatedAt: now }
      }
    }
    manifest.updatedAt = now
    await atomicWriteJson(stageManifestPath(projectDir), manifest)
  }

  return {
    async readReusable(stage, inputHash, schema) {
      const stageIndex = MOTION3D_GENERATION_STAGES.indexOf(stage)
      if (upstreamChanged || (resumeIndex >= 0 && stageIndex >= resumeIndex)) {
        return null
      }
      const entry = manifest.stages[stage]
      if (!entry || entry.status !== 'ok' || entry.inputHash !== inputHash) {
        return null
      }
      const filePath = join(projectDir, 'stages', entry.file || STAGE_FILE_BY_NAME[stage])
      const raw = await readFile(filePath, 'utf8').catch(() => null)
      if (!raw) {
        return null
      }
      try {
        const envelope = StageEnvelopeSchema.safeParse(JSON.parse(raw))
        if (!envelope.success || envelope.data.inputHash !== inputHash) {
          return null
        }
        const validated = schema.safeParse(envelope.data.data)
        return validated.success ? validated.data : null
      } catch {
        return null
      }
    },

    async saveSuccess(stage, inputHash, data, durationMs) {
      upstreamChanged = true
      const now = Date.now()
      const file = STAGE_FILE_BY_NAME[stage]
      await atomicWriteJson(join(projectDir, 'stages', file), {
        schemaVersion: 1,
        stage,
        inputHash,
        savedAt: now,
        data
      })
      manifest.stages[stage] = {
        stage,
        file,
        inputHash,
        schemaVersion: 1,
        status: 'ok',
        updatedAt: now,
        durationMs: Math.max(0, Math.round(durationMs))
      }
      manifest.updatedAt = now
      await atomicWriteJson(stageManifestPath(projectDir), manifest)
    },

    async saveFailure(stage, inputHash, error, durationMs) {
      const now = Date.now()
      manifest.stages[stage] = {
        stage,
        file: STAGE_FILE_BY_NAME[stage],
        inputHash,
        schemaVersion: 1,
        status: 'failed',
        updatedAt: now,
        durationMs: Math.max(0, Math.round(durationMs)),
        error: (error instanceof Error ? error.message : String(error)).slice(0, 500)
      }
      manifest.updatedAt = now
      await atomicWriteJson(stageManifestPath(projectDir), manifest).catch(() => {})
    },

    async copyCheckpointsTo(targetDir) {
      const sourceDir = join(projectDir, 'stages')
      if (!(await stat(sourceDir).catch(() => null))?.isDirectory()) {
        return
      }
      await cp(sourceDir, join(targetDir, 'stages'), { recursive: true, force: true })
    },

    getManifest() {
      return manifest
    }
  }
}
