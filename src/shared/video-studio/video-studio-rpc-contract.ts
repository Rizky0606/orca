import * as z from 'zod'
import { VideoStudioGenerationSchema } from './video-studio-generation-contract'
import {
  VideoStudioEngineSchema,
  VideoStudioProjectFields,
  VideoStudioProjectId,
  VideoStudioProjectSchema,
  VideoStudioRenderQualitySchema,
  VideoStudioRenderRecordSchema
} from './video-studio-project'
import { StyleIdSchema } from './video-studio-style-contract'
import {
  VideoEngineCheckResultSchema,
  VideoStudioCheckFindingSchema,
  VideoStudioCheckResultSchema,
  VideoStudioEngineStatusSchema,
  VideoStudioMissingToolSchema,
  type VideoStudioCheckFinding,
  type VideoStudioCheckResult,
  type VideoStudioEngineStatus,
  type VideoStudioMissingTool
} from './video-studio-validation-contract'

export * from './video-studio-asset-rpc-contract'
export * from './video-studio-document-rpc-contract'
export * from './video-studio-style-rpc-contract'
export {
  VideoStudioCheckFindingSchema,
  VideoStudioCheckResultSchema,
  VideoStudioEngineStatusSchema,
  VideoStudioMissingToolSchema,
  type VideoStudioCheckFinding,
  type VideoStudioCheckResult,
  type VideoStudioEngineStatus,
  type VideoStudioMissingTool
}

// ─── Method name constants ────────────────────────────────────────────────────

export const VIDEO_STUDIO_LIST_PROJECTS_METHOD = 'videoStudio.listProjects'
export const VIDEO_STUDIO_CREATE_PROJECT_METHOD = 'videoStudio.createProject'
export const VIDEO_STUDIO_UPDATE_PROJECT_METHOD = 'videoStudio.updateProject'
export const VIDEO_STUDIO_DELETE_PROJECT_METHOD = 'videoStudio.deleteProject'

export const VIDEO_STUDIO_PROBE_ENGINES_METHOD = 'videoStudio.probeEngines'
export const VIDEO_STUDIO_GET_COMPOSITION_STATE_METHOD = 'videoStudio.getCompositionState'
export const VIDEO_STUDIO_SCAFFOLD_COMPOSITION_METHOD = 'videoStudio.scaffoldComposition'
export const VIDEO_STUDIO_OPEN_COMPOSITION_WORKSPACE_METHOD = 'videoStudio.openCompositionWorkspace'
export const VIDEO_STUDIO_CHECK_COMPOSITION_METHOD = 'videoStudio.checkComposition'
export const VIDEO_STUDIO_START_RENDER_METHOD = 'videoStudio.startRender'
export const VIDEO_STUDIO_CANCEL_RENDER_METHOD = 'videoStudio.cancelRender'
export const VIDEO_STUDIO_SUBSCRIBE_JOBS_METHOD = 'videoStudio.subscribeJobs'
export const VIDEO_STUDIO_START_PREVIEW_METHOD = 'videoStudio.startPreview'
export const VIDEO_STUDIO_STOP_PREVIEW_METHOD = 'videoStudio.stopPreview'
export const VIDEO_STUDIO_READ_RENDER_OUTPUT_CHUNK_METHOD = 'videoStudio.readRenderOutputChunk'

export const VIDEO_STUDIO_MAX_OUTPUT_CHUNK_BYTES = 512 * 1024

// ─── Project CRUD ─────────────────────────────────────────────────────────────

export const VideoStudioListProjectsParams = z.strictObject({})
export const VideoStudioCreateProjectParams = VideoStudioProjectFields.strict()
export const VideoStudioUpdateProjectParams = z.strictObject({
  id: VideoStudioProjectId,
  changes: VideoStudioProjectFields.partial().strict()
})
export const VideoStudioDeleteProjectParams = z.strictObject({ id: VideoStudioProjectId })

export const VideoStudioListProjectsResult = z.object({
  projects: z.array(VideoStudioProjectSchema),
  invalidRecords: z.number().int().nonnegative()
})
export const VideoStudioCreateProjectResult = VideoStudioListProjectsResult.extend({
  projectId: VideoStudioProjectId
})
export const VideoStudioUpdateProjectResult = VideoStudioCreateProjectResult
export const VideoStudioDeleteProjectResult = VideoStudioListProjectsResult

// ─── Engine Probe ─────────────────────────────────────────────────────────────

export const VideoStudioProbeEnginesParams = z.strictObject({})
export const VideoStudioProbeEnginesResult = z.object({
  engines: z.array(VideoStudioEngineStatusSchema)
})

// ─── Composition State & Workspace ────────────────────────────────────────────

export const VideoStudioCompositionDriftSummarySchema = z.object({
  inSync: z.boolean(),
  hasWarnings: z.boolean(),
  plannedTotalDurationSeconds: z.number(),
  actualTotalDurationSeconds: z.number(),
  unmountedScenes: z.array(z.string()),
  missingFiles: z.array(z.string())
})
export type VideoStudioCompositionDriftSummary = z.infer<
  typeof VideoStudioCompositionDriftSummarySchema
>

export const VideoStudioCompositionStateSchema = z.object({
  initialized: z.boolean(),
  entryExists: z.boolean(),
  files: z.array(z.string()),
  previewActive: z.boolean(),
  previewUrl: z.string().optional(),
  checkStale: z.boolean().optional(),
  currentInputFingerprint: z.string().optional(),
  canGenerate3dFromResearch: z.boolean().optional(),
  canGenerate3dFromDraft: z.boolean().optional(),
  generationModels: z.array(z.string()).optional(),
  drift: VideoStudioCompositionDriftSummarySchema.optional()
})
export type VideoStudioCompositionState = z.infer<typeof VideoStudioCompositionStateSchema>

export const VideoStudioGetCompositionStateParams = z.strictObject({
  projectId: VideoStudioProjectId
})
export const VideoStudioGetCompositionStateResult = VideoStudioCompositionStateSchema

export const VideoStudioScaffoldCompositionParams = z.strictObject({
  projectId: VideoStudioProjectId,
  overwrite: z.boolean().optional(),
  fromStoryboard: z.boolean().optional(),
  styleProfileId: StyleIdSchema.optional()
})
export const VideoStudioScaffoldCompositionResult = VideoStudioCompositionStateSchema

export const VideoStudioOpenCompositionWorkspaceParams = z.strictObject({
  projectId: VideoStudioProjectId
})
export const VideoStudioOpenCompositionWorkspaceResult = z.object({
  folderWorkspaceId: z.string().min(1),
  worktreeId: z.string().min(1)
})

// ─── Composition Check ────────────────────────────────────────────────────────

export const VideoStudioCheckCompositionParams = z.strictObject({
  projectId: VideoStudioProjectId
})
export const VideoStudioCheckCompositionResult = VideoEngineCheckResultSchema.or(
  VideoStudioCheckResultSchema
)

// ─── Preview ──────────────────────────────────────────────────────────────────

export const VideoStudioPreviewStateSchema = z.object({
  active: z.boolean(),
  url: z.string().optional(),
  port: z.number().int().optional()
})
export type VideoStudioPreviewState = z.infer<typeof VideoStudioPreviewStateSchema>

export const VideoStudioStartPreviewParams = z.strictObject({
  projectId: VideoStudioProjectId,
  forceNew: z.boolean().optional()
})
export const VideoStudioStartPreviewResult = VideoStudioPreviewStateSchema

export const VideoStudioStopPreviewParams = z.strictObject({
  projectId: VideoStudioProjectId
})
export const VideoStudioStopPreviewResult = VideoStudioPreviewStateSchema

// ─── Render & Jobs ────────────────────────────────────────────────────────────

export const VideoStudioRenderJobStatusSchema = z.enum([
  'queued',
  'checking',
  'rendering',
  'completed',
  'failed',
  'cancelled'
])
export type VideoStudioRenderJobStatus = z.infer<typeof VideoStudioRenderJobStatusSchema>

export const VideoStudioRenderJobSnapshotSchema = z.object({
  projectId: VideoStudioProjectId,
  renderId: z.string().optional(),
  kind: z.enum(['check', 'render']),
  engine: VideoStudioEngineSchema,
  quality: VideoStudioRenderQualitySchema.optional(),
  status: VideoStudioRenderJobStatusSchema,
  progressPercent: z.number().min(0).max(100).optional(),
  stageLabel: z.string().optional(),
  logLines: z.array(z.string()),
  startedAt: z.number(),
  completedAt: z.number().optional(),
  error: z.string().optional(),
  record: VideoStudioRenderRecordSchema.optional(),
  checkResult: VideoStudioCheckCompositionResult.optional()
})
export type VideoStudioRenderJobSnapshot = z.infer<typeof VideoStudioRenderJobSnapshotSchema>

export const VideoStudioStartRenderParams = z
  .strictObject({
    projectId: VideoStudioProjectId,
    quality: VideoStudioRenderQualitySchema.default('looks'),
    generate3d: z.boolean().optional(),
    generation: VideoStudioGenerationSchema.optional(),
    startSeconds: z.number().nonnegative().optional(),
    endSeconds: z.number().positive().optional()
  })
  .refine(
    (v) =>
      v.startSeconds === undefined || v.endSeconds === undefined || v.endSeconds > v.startSeconds,
    {
      message: 'endSeconds must be greater than startSeconds',
      path: ['endSeconds']
    }
  )
  .refine((v) => !v.generate3d || (v.startSeconds === undefined && v.endSeconds === undefined), {
    message: 'Automatic 3D generation renders the full video',
    path: ['generate3d']
  })
  .refine((v) => v.generation === undefined || v.generate3d === true, {
    message: 'Generation settings require generate3d',
    path: ['generation']
  })
export type VideoStudioRenderOptions = Omit<
  z.infer<typeof VideoStudioStartRenderParams>,
  'projectId' | 'quality'
>
export const VideoStudioStartRenderResult = z.object({
  job: VideoStudioRenderJobSnapshotSchema
})

export const VideoStudioCancelRenderParams = z.strictObject({
  projectId: VideoStudioProjectId
})
export const VideoStudioCancelRenderResult = z.object({
  job: VideoStudioRenderJobSnapshotSchema.nullable()
})

export const VideoStudioSubscribeJobsParams = z.strictObject({
  projectId: VideoStudioProjectId.optional()
})

export const VideoStudioProjectFilesChangedPayloadSchema = z.object({
  projectId: VideoStudioProjectId,
  changedPaths: z.array(z.string().min(1)),
  revisions: z.record(z.string(), z.string()),
  externalEdit: z.boolean(),
  timestamp: z.number()
})
export type VideoStudioProjectFilesChangedPayload = z.infer<
  typeof VideoStudioProjectFilesChangedPayloadSchema
>

export const VideoStudioProjectFilesChangedEventSchema =
  VideoStudioProjectFilesChangedPayloadSchema.extend({
    type: z.literal('projectFilesChanged')
  })
export type VideoStudioProjectFilesChangedEvent = z.infer<
  typeof VideoStudioProjectFilesChangedEventSchema
>

export const VideoStudioJobsEventSchema = z.object({
  type: z.literal('jobs').optional(),
  revision: z.number().int().nonnegative(),
  engines: z.array(VideoStudioEngineStatusSchema).optional(),
  jobs: z.array(VideoStudioRenderJobSnapshotSchema),
  previews: z.record(z.string(), VideoStudioPreviewStateSchema).default({}),
  projectFilesChanged: VideoStudioProjectFilesChangedPayloadSchema.optional()
})
export type VideoStudioJobsEvent = z.infer<typeof VideoStudioJobsEventSchema>

export const VideoStudioSubscribeJobsEventSchema = z.union([
  VideoStudioJobsEventSchema,
  VideoStudioProjectFilesChangedEventSchema
])
export type VideoStudioSubscribeJobsEvent = z.infer<typeof VideoStudioSubscribeJobsEventSchema>

// ─── Bounded MP4 Chunk Streaming ──────────────────────────────────────────────

export const VideoStudioReadRenderOutputChunkParams = z.strictObject({
  projectId: VideoStudioProjectId,
  renderId: VideoStudioProjectId,
  offset: z.number().int().nonnegative(),
  maxBytes: z
    .number()
    .int()
    .min(1)
    .max(VIDEO_STUDIO_MAX_OUTPUT_CHUNK_BYTES)
    .default(256 * 1024)
})

export const VideoStudioReadRenderOutputChunkResult = z.object({
  dataBase64: z.string(),
  totalBytes: z.number().int().nonnegative(),
  nextOffset: z.number().int().nonnegative(),
  eof: z.boolean(),
  mimeType: z.literal('video/mp4')
})

// ─── TypeScript exports ───────────────────────────────────────────────────────

export type VideoStudioListProjectsParams = z.infer<typeof VideoStudioListProjectsParams>
export type VideoStudioCreateProjectParams = z.infer<typeof VideoStudioCreateProjectParams>
export type VideoStudioUpdateProjectParams = z.infer<typeof VideoStudioUpdateProjectParams>
export type VideoStudioDeleteProjectParams = z.infer<typeof VideoStudioDeleteProjectParams>
export type VideoStudioListProjectsResult = z.infer<typeof VideoStudioListProjectsResult>
export type VideoStudioCreateProjectResult = z.infer<typeof VideoStudioCreateProjectResult>
export type VideoStudioUpdateProjectResult = z.infer<typeof VideoStudioUpdateProjectResult>
export type VideoStudioDeleteProjectResult = z.infer<typeof VideoStudioDeleteProjectResult>
export type VideoStudioProbeEnginesParams = z.infer<typeof VideoStudioProbeEnginesParams>
export type VideoStudioProbeEnginesResult = z.infer<typeof VideoStudioProbeEnginesResult>
export type VideoStudioGetCompositionStateParams = z.infer<
  typeof VideoStudioGetCompositionStateParams
>
export type VideoStudioGetCompositionStateResult = z.infer<
  typeof VideoStudioGetCompositionStateResult
>
export type VideoStudioScaffoldCompositionParams = z.infer<
  typeof VideoStudioScaffoldCompositionParams
>
export type VideoStudioScaffoldCompositionResult = z.infer<
  typeof VideoStudioScaffoldCompositionResult
>
export type VideoStudioOpenCompositionWorkspaceParams = z.infer<
  typeof VideoStudioOpenCompositionWorkspaceParams
>
export type VideoStudioOpenCompositionWorkspaceResult = z.infer<
  typeof VideoStudioOpenCompositionWorkspaceResult
>
export type VideoStudioCheckCompositionParams = z.infer<typeof VideoStudioCheckCompositionParams>
export type VideoStudioCheckCompositionResult = z.infer<typeof VideoStudioCheckCompositionResult>
export type VideoStudioStartPreviewParams = z.infer<typeof VideoStudioStartPreviewParams>
export type VideoStudioStartPreviewResult = z.infer<typeof VideoStudioStartPreviewResult>
export type VideoStudioStopPreviewParams = z.infer<typeof VideoStudioStopPreviewParams>
export type VideoStudioStopPreviewResult = z.infer<typeof VideoStudioStopPreviewResult>
export type VideoStudioStartRenderParams = z.infer<typeof VideoStudioStartRenderParams>
export type VideoStudioStartRenderResult = z.infer<typeof VideoStudioStartRenderResult>
export type VideoStudioCancelRenderParams = z.infer<typeof VideoStudioCancelRenderParams>
export type VideoStudioCancelRenderResult = z.infer<typeof VideoStudioCancelRenderResult>
export type VideoStudioSubscribeJobsParams = z.infer<typeof VideoStudioSubscribeJobsParams>
export type VideoStudioReadRenderOutputChunkParams = z.infer<
  typeof VideoStudioReadRenderOutputChunkParams
>
export type VideoStudioReadRenderOutputChunkResult = z.infer<
  typeof VideoStudioReadRenderOutputChunkResult
>
