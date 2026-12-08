import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import {
  cancelVideoStudioRenderForTarget,
  checkVideoStudioCompositionForTarget,
  getVideoStudioCompositionStateForTarget,
  scaffoldVideoStudioCompositionForTarget,
  startVideoStudioPreviewForTarget,
  startVideoStudioRenderForTarget,
  stopVideoStudioPreviewForTarget
} from '@/runtime/video-studio/video-studio-client'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type { RuntimeClientTarget } from '../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import type { VideoStudioProject } from '../../../../shared/video-studio/video-studio-project'
import type {
  VideoStudioCompositionState,
  VideoStudioPreviewState,
  VideoStudioRenderJobSnapshot
} from '../../../../shared/video-studio/video-studio-rpc-contract'
import { useVideoStudioEngineProbe } from './use-video-studio-engine-probe'
import {
  loadProductionRenderVideo,
  mapProductionRpcError,
  openVideoStudioWorkspaceInApp,
  prepareVideoStudioWorkspace,
  releaseVideoObjectUrl,
  runWithProductionBusy,
  subscribeProductionProjectStream,
  triggerVideoDownload,
  type VideoStudioCheckResultView,
  type VideoStudioProductionController
} from './video-studio-production-actions'

export { useVideoStudioEngineProbe, type VideoStudioProductionController }

export function useVideoStudioProduction(params: {
  hostId: ExecutionHostId
  target: RuntimeClientTarget
  pairingRevision: number | undefined
  project: VideoStudioProject | undefined
  briefRevision?: string
  onRenderFinished: (job: VideoStudioRenderJobSnapshot) => void
  engineProbe: ReturnType<typeof useVideoStudioEngineProbe>
}): VideoStudioProductionController {
  const { hostId, target, pairingRevision, project, onRenderFinished, engineProbe } = params
  const t = useTranslate()
  const mounted = useRef(true)
  const videoUrlRef = useRef<string | null>(null)
  const lastFinishedRenderId = useRef<string | undefined>(undefined)

  const [composition, setComposition] = useState<VideoStudioCompositionState | null>(null)
  const [checkResult, setCheckResult] = useState<VideoStudioCheckResultView | null>(null)
  const [job, setJob] = useState<VideoStudioRenderJobSnapshot | null>(null)
  const [preview, setPreview] = useState<VideoStudioPreviewState>({ active: false })
  const [busyAction, setBusyAction] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [selectedRenderId, setSelectedRenderId] = useState<string | null>(null)
  const [videoUrl, setVideoUrl] = useState<string | null>(null)
  const [loadingVideo, setLoadingVideo] = useState(false)
  const [externalChangedPaths, setExternalChangedPaths] = useState<string[]>([])
  const [compRefreshTick, setCompRefreshTick] = useState(0)

  const projectId = project?.id
  const loadRender = (renderId: string, downloadName?: string) => {
    if (projectId) {
      loadProductionRenderVideo({
        t,
        target,
        pairingRevision,
        projectId,
        renderId,
        downloadName,
        videoUrlRef,
        isMounted: () => mounted.current,
        setBusy: setBusyAction,
        setSelectedRenderId,
        setError,
        setLoadingVideo,
        setVideoUrl
      })
    }
  }
  const handleFinishedRender = useEffectEvent((finished: VideoStudioRenderJobSnapshot) => {
    setCompRefreshTick((tick) => tick + 1)
    onRenderFinished(finished)
    if (finished.record && projectId) {
      loadRender(finished.record.id)
    }
  })

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      releaseVideoObjectUrl(videoUrlRef)
    }
  }, [])

  useEffect(() => {
    if (!projectId) {
      return
    }
    let cancelled = false
    void getVideoStudioCompositionStateForTarget(target, { projectId }, pairingRevision)
      .then((state) => {
        if (!cancelled) {
          setComposition(state)
          setPreview({ active: state.previewActive, url: state.previewUrl })
        }
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [target, pairingRevision, projectId, params.briefRevision, compRefreshTick])

  useEffect(() => {
    if (!projectId) {
      return
    }
    return subscribeProductionProjectStream({
      target,
      projectId,
      lastFinishedRenderId,
      setEngines: () => {},
      setJob,
      setCheckResult,
      setPreview,
      setSelectedRenderId,
      onRenderFinished: handleFinishedRender,
      onExternalEdit: (paths) => {
        setExternalChangedPaths(paths)
        setCompRefreshTick((n) => n + 1)
      }
    })
  }, [target, pairingRevision, projectId])

  const runAction = (
    action: string,
    work: (id: string) => Promise<void>,
    reportError = true,
    projectIdOverride?: string
  ) => {
    const id = projectIdOverride ?? projectId
    if (!id) {
      return
    }
    if (reportError) {
      setError(null)
    }
    void runWithProductionBusy(
      setBusyAction,
      () => mounted.current,
      action,
      () => work(id)
    ).catch((reason: unknown) => {
      if (reportError && mounted.current) {
        setError(mapProductionRpcError(t, reason))
      }
    })
  }

  return {
    engines: engineProbe.engines,
    probingEngines: engineProbe.probingEngines,
    composition,
    checkResult,
    job,
    preview,
    busyAction,
    error,
    selectedRenderId,
    videoUrl,
    loadingVideo,
    externalChangedPaths,
    dismissExternalChanges: () => {
      setExternalChangedPaths([])
      setCompRefreshTick((n) => n + 1)
    },
    recheckEngines: () => {
      engineProbe.reprobeEngines()
      setCompRefreshTick((n) => n + 1)
    },
    scaffoldComposition: (overwrite = false, fromStoryboard = false, onSuccess) =>
      runAction('scaffold', async (id) => {
        const next = await scaffoldVideoStudioCompositionForTarget(
          target,
          { projectId: id, overwrite, ...(fromStoryboard ? { fromStoryboard } : {}) },
          pairingRevision
        )
        if (mounted.current) {
          setComposition(next)
          onSuccess?.()
        }
      }),
    openInWorkspace: () =>
      runAction('openWorkspace', (id) =>
        openVideoStudioWorkspaceInApp({ target, pairingRevision, hostId, projectId: id })
      ),
    prepareRepairWorkspace: projectId
      ? () => prepareVideoStudioWorkspace({ target, pairingRevision, hostId, projectId })
      : undefined,
    runCheck: () =>
      runAction('check', async (id) => {
        setCheckResult(null)
        const result = await checkVideoStudioCompositionForTarget(
          target,
          { projectId: id },
          pairingRevision
        )
        if (mounted.current) {
          setCheckResult(result)
          setCompRefreshTick((tick) => tick + 1)
        }
      }),
    startPreview: () =>
      runAction('preview', async (id) => {
        const nextPreview = await startVideoStudioPreviewForTarget(
          target,
          { projectId: id },
          pairingRevision
        )
        if (mounted.current) {
          setPreview(nextPreview)
        }
      }),
    stopPreview: () =>
      runAction(
        'stopPreview',
        async (id) => {
          const nextPreview = await stopVideoStudioPreviewForTarget(
            target,
            { projectId: id },
            pairingRevision
          )
          if (mounted.current) {
            setPreview(nextPreview)
          }
        },
        false
      ),
    startRender: (quality, options, projectIdOverride) =>
      runAction(
        'render',
        async (id) => {
          if (options?.approveDraftRenderId) {
            const result = await checkVideoStudioCompositionForTarget(
              target,
              { projectId: id },
              pairingRevision
            )
            if (mounted.current && id === projectId) {
              setCheckResult(result)
              setCompRefreshTick((tick) => tick + 1)
            }
          }
          const { job: started } = await startVideoStudioRenderForTarget(
            target,
            { projectId: id, quality, ...options },
            pairingRevision
          )
          if (mounted.current && id === projectId) {
            setJob((current) =>
              current &&
              (current.renderId === started.renderId || current.startedAt > started.startedAt)
                ? current
                : started
            )
          }
        },
        true,
        projectIdOverride
      ),
    cancelRender: () => {
      if (projectId) {
        void cancelVideoStudioRenderForTarget(target, { projectId }, pairingRevision).catch(
          () => {}
        )
      }
    },
    selectRender: (renderId) => loadRender(renderId),
    saveRender: (renderId) => {
      const record = project?.renders.find((r) => r.id === renderId)
      if (!record) {
        return
      }
      if (selectedRenderId === renderId && videoUrlRef.current) {
        triggerVideoDownload(videoUrlRef.current, record.fileName)
        return
      }
      loadRender(renderId, record.fileName)
    }
  }
}
