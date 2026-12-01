import { useEffect, useRef, useState } from 'react'
import type { VideoStudioProject } from '../../../src/shared/video-studio/video-studio-project'
import type { VideoStudioRenderJobSnapshot } from '../../../src/shared/video-studio/video-studio-rpc-contract'
import { ListRow } from '../components/list/ListGroup'
import type { Translate } from '../i18n/mobile-i18n'
import { useMobileTranslation } from '../i18n/use-mobile-translation'
import { SettingsNote, SettingsSection } from '../settings/settings-screen-frame'
import type { RpcClient } from '../transport/rpc/rpc-client-contract'
import {
  changeHostVideoRender,
  listHostVideoProjects,
  readHostVideoProject,
  watchHostVideoJobs
} from './host-feature-browse-operations'

function renderJobLabel(t: Translate, job: VideoStudioRenderJobSnapshot): string {
  switch (job.status) {
    case 'completed':
      return t('videoStudio.renderCompleted', 'Render complete')
    case 'failed':
      return t('videoStudio.renderFailed', 'Render failed')
    case 'cancelled':
      return t('videoStudio.renderCancelled', 'Render cancelled')
    case 'queued':
    case 'checking':
    case 'rendering':
      break
  }
  switch (job.stageLabel) {
    case 'generate_research':
      return t('videoStudio.generatingVideoResearch', 'Researching the video idea')
    case 'generate_idea':
      return t('videoStudio.generateIdea', 'Planning the video…')
    case 'generate_narration':
      return t('videoStudio.generateNarration', 'Generating narration…')
    case 'generate_composition':
      return t('videoStudio.generateComposition', 'Building the 3D composition…')
    case 'generate_check':
      return t('videoStudio.generateCheck', 'Checking the composition…')
    case undefined:
    default:
      switch (job.status) {
        case 'queued':
          return t('videoStudio.renderQueued', 'Render queued')
        case 'checking':
          return t('videoStudio.generateCheck', 'Checking the composition…')
        case 'rendering':
          return t('videoStudio.renderingVideo', 'Rendering video…')
      }
  }
}

function renderErrorMessage(t: Translate, error: string): string {
  switch (error) {
    case 'video_studio_auto_3d_model_unavailable':
      return t(
        'videoStudio.generationModelUnavailable',
        'The selected model is unavailable on the project host.'
      )
    case 'video_studio_auto_3d_research_failed':
      return t(
        'videoStudio.generationResearchFailed',
        'Orca could not find usable sources for the video.'
      )
    case 'video_studio_auto_3d_model_missing':
      return t(
        'videoStudio.generate3dModelMissing',
        'Configure the text model on the project host. The default provider requires ZROUTER_API_KEY.'
      )
    case 'video_studio_auto_3d_model_failed':
      return t(
        'videoStudio.generate3dModelFailed',
        'The text service could not write the script. Check the model settings and connection on the project host, then retry.'
      )
    case 'video_studio_auto_3d_plan_invalid':
      return t(
        'videoStudio.generate3dPlanInvalid',
        'The model returned a script Orca could not use. Revise the project prompt or try again.'
      )
    case 'video_studio_auto_3d_voice_missing':
      return t(
        'videoStudio.generate3dVoiceMissing',
        'Install edge-tts and FFprobe on the project host, then retry.'
      )
    case 'video_studio_auto_3d_voice_failed':
      return t(
        'videoStudio.generate3dVoiceFailed',
        'The speech service could not generate narration. Check Edge TTS and the connection on the project host, then retry.'
      )
    case 'video_studio_auto_3d_existing_files':
      return t(
        'videoStudio.generate3dExistingFiles',
        'Use an empty project or a research draft with its original composition to generate a 3D video.'
      )
    case 'video_studio_auto_3d_composition_failed':
      return t(
        'videoStudio.generate3dCompositionFailed',
        'Orca could not build or validate the 3D composition.'
      )
    case 'video_studio_auto_3d_asset_failed':
      return t(
        'videoStudio.generate3dAssetFailed',
        'Orca could not prepare the 3D assets on the project host.'
      )
    default:
      return error
  }
}

export function HostVideoProjectInspector({
  client,
  project,
  onCatalogUpdate
}: {
  client: RpcClient
  project: VideoStudioProject
  onCatalogUpdate: (catalog: Awaited<ReturnType<typeof listHostVideoProjects>>) => void
}) {
  const t = useMobileTranslation()
  const [details, setDetails] = useState<Awaited<ReturnType<typeof readHostVideoProject>>>()
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [job, setJob] = useState<VideoStudioRenderJobSnapshot | null>()
  const [streamFailed, setStreamFailed] = useState(false)
  const [action, setAction] = useState<'generate' | 'cancel' | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const currentScope = useRef<() => boolean>(() => false)
  const actionPending = useRef(false)
  const { id: projectId, engine } = project
  const renderJob = job?.kind === 'render' ? job : null
  const completedAt = renderJob?.completedAt
  const completedRenderId = renderJob?.record?.id

  useEffect(() => {
    let active = true
    const current = () => active && client.getState() === 'connected'
    currentScope.current = current
    const unwatch =
      engine === 'hyperframes'
        ? watchHostVideoJobs(client, (event) => {
            if (current()) {
              setStreamFailed(event === null)
              if (event) {
                setJob(event.jobs.find((item) => item.projectId === projectId) ?? null)
              }
            }
          })
        : undefined
    return () => {
      active = false
      unwatch?.()
    }
  }, [client, projectId, engine, attempt])

  useEffect(() => {
    let active = true
    const generation = client.getGeneration?.()
    const current = () =>
      active && client.getState() === 'connected' && client.getGeneration?.() === generation
    void readHostVideoProject(client, { id: projectId, engine }, current)
      .then((result) => {
        if (current()) {
          setDetails(result)
        }
      })
      .catch(() => {
        if (current()) {
          setFailed(true)
        }
      })
    if (completedAt) {
      void listHostVideoProjects(client, current)
        .then((catalog) => {
          if (current()) {
            onCatalogUpdate(catalog)
          }
        })
        .catch(() => {})
    }
    return () => {
      active = false
    }
  }, [client, projectId, engine, attempt, completedAt, onCatalogUpdate])

  async function renderAction(next: 'generate' | 'cancel') {
    const connected = currentScope.current
    const generation = client.getGeneration?.()
    const current = () => connected() && client.getGeneration?.() === generation
    if (!current() || actionPending.current) {
      return
    }
    actionPending.current = true
    setAction(next)
    setActionError(null)
    try {
      const result = await changeHostVideoRender(client, projectId, next, current)
      if (current() && result.job) {
        const started = result.job
        setJob((previous) => {
          return previous && previous.startedAt >= started.startedAt ? previous : started
        })
      }
    } catch (error) {
      if (connected()) {
        setActionError(
          error instanceof Error && error.message
            ? error.message
            : next === 'generate'
              ? t('videoStudio.generate3dStartFailed', 'Could not start video generation.')
              : t('videoStudio.cancelRenderFailed', 'Could not cancel the render.')
        )
      }
    } finally {
      actionPending.current = false
      if (connected()) {
        setAction(null)
      }
    }
  }

  if (failed) {
    return (
      <SettingsSection>
        <ListRow
          title={t('hostScreen.featureBrowse.loadError', 'Could not load this host. Try again.')}
          onPress={() => {
            setFailed(false)
            setAttempt((value) => value + 1)
          }}
        />
      </SettingsSection>
    )
  }
  if (!details) {
    return <SettingsNote>{t('common.loading', 'Loading…')}</SettingsNote>
  }
  const isRunning =
    job?.status === 'queued' || job?.status === 'checking' || job?.status === 'rendering'
  const fromResearch = details.composition?.canGenerate3dFromResearch === true
  const fromDraft = details.composition?.canGenerate3dFromDraft === true
  const canGenerate =
    engine === 'hyperframes' &&
    (fromResearch ||
      fromDraft ||
      (details.composition?.files.length === 0 && !details.documents.storyboard?.frames.length)) &&
    !project.renders.length &&
    !completedRenderId
  const renderError = actionError ?? (renderJob?.status === 'failed' ? renderJob.error : undefined)
  const showGenerate = canGenerate && !isRunning && action !== 'generate'
  return (
    <>
      {canGenerate || renderJob || action || actionError ? (
        <SettingsSection
          footer={
            <>
              {renderError ? (
                <SettingsNote error>{renderErrorMessage(t, renderError)}</SettingsNote>
              ) : null}
              {showGenerate ? (
                <SettingsNote>
                  {fromResearch
                    ? t(
                        'videoStudio.generate3dResearchDescription',
                        'Orca keeps the research brief and sources and backs up the draft. The host sends research context to the text model and narration text to Edge TTS.'
                      )
                    : fromDraft
                      ? t(
                          'videoStudio.generate3dDraftDescription',
                          'Orca applies the selected OpenMotion preset and backs up the draft. The host sends draft context to the text model and narration text to Edge TTS.'
                        )
                      : t(
                          'videoStudio.generate3dDescription',
                          'The host sends your prompt or title to the configured text model and narration text to Edge TTS.'
                        )}
                </SettingsNote>
              ) : null}
            </>
          }
        >
          {showGenerate ? (
            <ListRow
              title={t('videoStudio.generate3dVideo', 'Generate 3D video')}
              onPress={() => void renderAction('generate')}
              disabled={job === undefined || streamFailed || action !== null}
            />
          ) : null}
          {action === 'generate' && !isRunning ? (
            <ListRow title={t('videoStudio.generationStarting', 'Starting video generation…')} />
          ) : null}
          {renderJob ? (
            <ListRow
              title={renderJobLabel(t, renderJob)}
              wrapTitle
              value={
                renderJob.progressPercent === undefined
                  ? undefined
                  : t('videoStudio.renderProgress', '{{percent}}%', {
                      percent: Math.round(renderJob.progressPercent)
                    })
              }
            />
          ) : null}
          {renderJob && isRunning ? (
            <ListRow
              title={t('videoStudio.cancelRender', 'Cancel render')}
              onPress={() => void renderAction('cancel')}
              busy={action === 'cancel'}
              disabled={action === 'generate'}
            />
          ) : null}
          {streamFailed ? (
            <ListRow
              title={t('videoStudio.renderProgressUnavailable', 'Could not load render progress.')}
              wrapTitle
              value={t('common.retry', 'Retry')}
              disabled={action !== null}
              onPress={() => {
                setStreamFailed(false)
                setJob(undefined)
                setAttempt((value) => value + 1)
              }}
            />
          ) : null}
        </SettingsSection>
      ) : null}
      {details.style.profile ? (
        <SettingsSection title={t('videoStudio.style', 'Style')}>
          <ListRow title={details.style.profile.name} />
        </SettingsSection>
      ) : null}
      <SettingsSection title={t('videoStudio.script', 'Script')}>
        {details.documents.briefMarkdown.trim() ? (
          <SettingsNote>{details.documents.briefMarkdown.trim()}</SettingsNote>
        ) : null}
        {details.documents.scriptMarkdown.trim() ? (
          <SettingsNote>{details.documents.scriptMarkdown.trim()}</SettingsNote>
        ) : null}
      </SettingsSection>
      <SettingsSection title={t('videoStudio.storyboard', 'Storyboard')}>
        {details.documents.storyboard?.frames.map((frame) => (
          <ListRow
            key={frame.sceneId}
            title={frame.title}
            subtitle={String(frame.duration)}
            value={frame.status}
          />
        ))}
      </SettingsSection>
      <SettingsSection title={t('videoStudio.assets', 'Assets')}>
        {details.assets.map((asset) => (
          <ListRow key={asset.id} title={asset.name} value={asset.type} />
        ))}
      </SettingsSection>
      <SettingsSection title={t('videoStudio.motionPresets', 'Motion presets')}>
        {details.motion.map((preset) => (
          <ListRow key={preset.id} title={preset.name ?? preset.id} value={preset.executionKind} />
        ))}
      </SettingsSection>
    </>
  )
}
