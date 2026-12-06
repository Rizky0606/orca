import {
  VideoStudioCreateProjectParams,
  type VideoStudioCreateProjectParams as ProjectFields
} from '../../../../shared/video-studio/video-studio-rpc-contract'

export const DEFAULT_FPS = 30

export type VideoStudioDraft = Omit<ProjectFields, 'durationSeconds'> & {
  durationSeconds: string
}

export const AUTO_GENERATE_PROJECT_DEFAULTS: ProjectFields = {
  title: 'Auto Video',
  prompt: '',
  aspectRatio: '9:16',
  durationSeconds: 75,
  workflowStage: 'production',
  engine: 'hyperframes',
  fps: DEFAULT_FPS
}

const defaults: ProjectFields = {
  title: '',
  prompt: '',
  aspectRatio: '9:16',
  durationSeconds: 75,
  workflowStage: 'production',
  engine: 'hyperframes',
  fps: DEFAULT_FPS
}

export function videoStudioDraft(project: ProjectFields = defaults): VideoStudioDraft {
  const {
    title,
    prompt,
    aspectRatio,
    durationSeconds,
    workflowStage,
    engine,
    fps,
    styleProfileId
  } = project
  return {
    title,
    prompt,
    aspectRatio,
    durationSeconds: String(durationSeconds),
    workflowStage,
    engine,
    fps,
    styleProfileId
  }
}

export function parseVideoStudioDraft(draft: VideoStudioDraft) {
  const cleanedStyleId = draft.styleProfileId?.trim() || undefined
  const result = VideoStudioCreateProjectParams.safeParse({
    ...draft,
    styleProfileId: cleanedStyleId,
    durationSeconds: draft.durationSeconds.trim() ? Number(draft.durationSeconds) : undefined
  })
  return result.success
    ? { project: result.data }
    : { errors: result.error.issues.map(({ path }) => path[0]) }
}
