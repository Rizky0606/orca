import type { Translate } from '@/i18n/use-translate'
import { activateAndRevealFolderWorkspaceWithOutcome } from '@/lib/workspace/activation/worktree-activation'
import { findFolderWorkspaceOwner } from '@/lib/workspace/ownership/folder-workspace-runtime-owner'
import { runtimeTargetEnvironmentId } from '@/runtime/rpc/targets/runtime-client-target'
import { mapProductionRpcError } from './video-studio-production-errors'
import {
  openVideoStudioCompositionWorkspaceForTarget,
  readVideoStudioRenderOutputChunkForTarget,
  subscribeVideoStudioJobsForTarget
} from '@/runtime/video-studio/video-studio-client'
import { useAppStore } from '@/store'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type { RuntimeClientTarget } from '../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import type {
  VideoStudioCheckResult,
  VideoStudioCompositionState,
  VideoStudioEngineStatus,
  VideoStudioPreviewState,
  VideoStudioRenderJobSnapshot,
  VideoStudioRenderOptions,
  VideoStudioStartRenderParams
} from '../../../../shared/video-studio/video-studio-rpc-contract'
import type { ValidationStatus } from '../../../../shared/video-studio/video-studio-validation-contract'

export { mapProductionRpcError }

export type VideoStudioCheckResultView = VideoStudioCheckResult & {
  status?: ValidationStatus
  stale?: boolean
  skippedChecks?: string[]
  productionGate?: { allowed: boolean; blockingReasons: string[] }
  browserSkipped?: boolean
}

export type VideoStudioProductionController = {
  engines: VideoStudioEngineStatus[] | null
  probingEngines: boolean
  composition: VideoStudioCompositionState | null
  checkResult: VideoStudioCheckResultView | null
  job: VideoStudioRenderJobSnapshot | null
  preview: VideoStudioPreviewState
  busyAction: string | null
  error: string | null
  selectedRenderId: string | null
  videoUrl: string | null
  loadingVideo: boolean
  externalChangedPaths?: string[]
  dismissExternalChanges?: () => void
  recheckEngines: () => void
  scaffoldComposition: (
    overwrite?: boolean,
    fromStoryboard?: boolean,
    onSuccess?: () => void
  ) => void
  openInWorkspace: () => void
  prepareRepairWorkspace?: () => Promise<VideoStudioRepairWorkspace>
  runCheck: () => void
  startPreview: () => void
  stopPreview: () => void
  startRender: (
    quality: VideoStudioStartRenderParams['quality'],
    options?: VideoStudioRenderOptions,
    projectIdOverride?: string
  ) => void
  cancelRender: () => void
  selectRender: (renderId: string) => void
  saveRender: (renderId: string) => void
}

export async function runWithProductionBusy(
  setBusy: (action: string | null) => void,
  isMounted: () => boolean,
  action: string,
  work: () => Promise<void>
): Promise<void> {
  setBusy(action)
  try {
    await work()
  } finally {
    if (isMounted()) {
      setBusy(null)
    }
  }
}

export async function fetchRenderBlobUrl(
  target: RuntimeClientTarget,
  pairingRevision: number | undefined,
  projectId: string,
  renderId: string
): Promise<string> {
  const chunks: Uint8Array<ArrayBuffer>[] = []
  let offset = 0
  let eof = false
  while (!eof) {
    const prevOffset = offset
    const res = await readVideoStudioRenderOutputChunkForTarget(
      target,
      { projectId, renderId, offset, maxBytes: 256 * 1024 },
      pairingRevision
    )
    const raw = atob(res.dataBase64)
    const bytes = new Uint8Array(raw.length)
    for (let i = 0; i < raw.length; i++) {
      bytes[i] = raw.charCodeAt(i)
    }
    chunks.push(bytes)
    offset = res.nextOffset
    eof = res.eof || (res.nextOffset <= prevOffset && res.dataBase64.length === 0)
  }
  return URL.createObjectURL(new Blob(chunks, { type: 'video/mp4' }))
}

export function triggerVideoDownload(url: string, fileName: string): void {
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = fileName
  anchor.click()
}

export function loadProductionRenderVideo(params: {
  t: Translate
  target: RuntimeClientTarget
  pairingRevision: number | undefined
  projectId: string
  renderId: string
  downloadName?: string
  videoUrlRef: { current: string | null }
  isMounted: () => boolean
  setBusy: (action: string | null) => void
  setSelectedRenderId: (id: string | null) => void
  setError: (error: string | null) => void
  setLoadingVideo: (loading: boolean) => void
  setVideoUrl: (url: string | null) => void
}): void {
  const {
    t,
    target,
    pairingRevision,
    projectId,
    renderId,
    downloadName,
    videoUrlRef,
    isMounted,
    setBusy,
    setSelectedRenderId,
    setError,
    setLoadingVideo,
    setVideoUrl
  } = params
  setSelectedRenderId(renderId)
  setError(null)
  setLoadingVideo(true)
  void runWithProductionBusy(setBusy, isMounted, 'loadVideo', async () => {
    const nextUrl = await fetchRenderBlobUrl(target, pairingRevision, projectId, renderId)
    if (!isMounted()) {
      URL.revokeObjectURL(nextUrl)
      return
    }
    releaseVideoObjectUrl(videoUrlRef)
    videoUrlRef.current = nextUrl
    setVideoUrl(nextUrl)
    setLoadingVideo(false)
    if (downloadName) {
      triggerVideoDownload(nextUrl, downloadName)
    }
  }).catch((reason: unknown) => {
    if (isMounted()) {
      setLoadingVideo(false)
      setError(mapProductionRpcError(t, reason))
    }
  })
}

export function subscribeProductionProjectStream(params: {
  target: RuntimeClientTarget
  projectId: string
  lastFinishedRenderId: { current: string | undefined }
  setEngines: (engines: VideoStudioEngineStatus[]) => void
  setJob: (job: VideoStudioRenderJobSnapshot | null) => void
  setCheckResult: (checkResult: VideoStudioCheckResult) => void
  setPreview: (preview: VideoStudioPreviewState) => void
  setSelectedRenderId: (renderId: string) => void
  onRenderFinished: (job: VideoStudioRenderJobSnapshot) => void
  onExternalEdit: (changedPaths: string[]) => void
}): () => void {
  let cancelled = false
  let subscription: { unsubscribe: () => void } | undefined
  void subscribeVideoStudioJobsForTarget(
    params.target,
    { projectId: params.projectId },
    {
      onEvent: (event) => {
        if (cancelled) {
          return
        }
        if (event.engines) {
          params.setEngines(event.engines)
        }
        const nextJob = event.jobs.find((item) => item.projectId === params.projectId) ?? null
        params.setJob(nextJob)
        if (nextJob?.checkResult) {
          params.setCheckResult(nextJob.checkResult)
        }
        params.setPreview(event.previews[params.projectId] ?? { active: false })
        if (
          nextJob?.kind === 'render' &&
          nextJob.completedAt !== undefined &&
          nextJob.renderId !== params.lastFinishedRenderId.current
        ) {
          params.lastFinishedRenderId.current = nextJob.renderId
          params.onRenderFinished(nextJob)
          if (nextJob.record) {
            params.setSelectedRenderId(nextJob.record.id)
          }
        }
      },
      onFilesChanged: (event) => {
        if (!cancelled && event.externalEdit && event.projectId === params.projectId) {
          params.onExternalEdit(event.changedPaths)
        }
      }
    }
  ).then((sub) => {
    if (cancelled) {
      sub.unsubscribe()
    } else {
      subscription = sub
    }
  })
  return () => {
    cancelled = true
    subscription?.unsubscribe()
  }
}

export type VideoStudioRepairWorkspace = {
  worktreeId: string
  hostId: ExecutionHostId
  reveal: (providesInitialSurface?: boolean) => boolean
}

type VideoStudioWorkspaceRequest = {
  target: RuntimeClientTarget
  pairingRevision: number | undefined
  hostId: ExecutionHostId
  projectId: string
}

const openingVideoStudioWorkspaces = new Map<string, Promise<VideoStudioRepairWorkspace>>()

export function prepareVideoStudioWorkspace(params: VideoStudioWorkspaceRequest) {
  const key = JSON.stringify([params.hostId, params.pairingRevision, params.projectId])
  const pending = openingVideoStudioWorkspaces.get(key)
  if (pending) {
    return pending
  }
  const opening = loadVideoStudioWorkspace(params).finally(() => {
    openingVideoStudioWorkspaces.delete(key)
  })
  openingVideoStudioWorkspaces.set(key, opening)
  return opening
}

async function loadVideoStudioWorkspace(
  params: VideoStudioWorkspaceRequest
): Promise<VideoStudioRepairWorkspace> {
  const opened = await openVideoStudioCompositionWorkspaceForTarget(
    params.target,
    { projectId: params.projectId },
    params.pairingRevision
  )
  const catalogOptions = {
    runtimeEnvironmentId: runtimeTargetEnvironmentId(params.target),
    throwOnError: true
  }
  await useAppStore.getState().fetchProjectGroups(catalogOptions)
  await useAppStore.getState().fetchFolderWorkspaces(catalogOptions)
  if (!findFolderWorkspaceOwner(useAppStore.getState(), opened.folderWorkspaceId, params.hostId)) {
    throw new Error('video_studio_workspace_unavailable')
  }
  return {
    worktreeId: opened.worktreeId,
    hostId: params.hostId,
    reveal: (providesInitialSurface) =>
      'opened' in
      activateAndRevealFolderWorkspaceWithOutcome(opened.folderWorkspaceId, {
        executionHostId: params.hostId,
        providesInitialSurface
      })
  }
}

export async function openVideoStudioWorkspaceInApp(
  params: VideoStudioWorkspaceRequest
): Promise<void> {
  const workspace = await prepareVideoStudioWorkspace(params)
  workspace.reveal()
}

export function releaseVideoObjectUrl(ref: { current: string | null }): void {
  if (ref.current) {
    URL.revokeObjectURL(ref.current)
    ref.current = null
  }
}
