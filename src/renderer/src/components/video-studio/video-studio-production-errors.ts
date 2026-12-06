import type { Translate } from '@/i18n/use-translate'
import { RuntimeRpcCallError } from '@/runtime/rpc/calls/runtime-rpc-result'
import { mapGenerationMediaError } from './video-studio-generation-media-errors'

export function mapAuto3dError(t: Translate, code: string | undefined): string | undefined {
  switch (code) {
    case 'video_studio_auto_3d_model_unavailable':
      return t(
        'videoStudio.generationModelUnavailable',
        'That model is unavailable on the project host. Select a configured model and retry.'
      )
    case 'video_studio_auto_3d_research_failed':
      return t(
        'videoStudio.generationResearchFailed',
        'Orca could not find usable sources. Try a different topic or check web search settings on the host.'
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
    case 'video_studio_auto_3d_script_rejected':
      return t(
        'videoStudio.generate3dScriptRejected',
        'The beat script did not pass quality review after revision rounds. Refine the topic or resume from the script stage.'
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
    case 'video_studio_llm_timeout':
      return t(
        'videoStudio.generate3dLlmTimeout',
        'The AI model timed out while generating this stage. Retry Auto Generate Video or configure a faster model on the host.'
      )
    case 'video_studio_auto_3d_composition_failed':
      return t(
        'videoStudio.generate3dCompositionFailed',
        'Orca could not build or validate the 3D composition. Check the job logs for details.'
      )
    case 'video_studio_auto_3d_asset_failed':
      return t(
        'videoStudio.generate3dAssetFailed',
        'Orca could not prepare the 3D assets on the project host. Check the job logs for details.'
      )
    case 'video_studio_producer_review_required':
      return t(
        'videoStudio.producerNeedsReview',
        'Review the current draft before rendering a final video.'
      )
    case 'video_studio_producer_stale_draft':
      return t(
        'videoStudio.producerStaleDraft',
        'The draft no longer matches the composition. Render a new review draft.'
      )
    case 'video_studio_producer_missing_audio':
      return t(
        'videoStudio.producerMissingAudio',
        'The render is missing its narration audio. Fix it and render another draft.'
      )
    case 'video_studio_producer_incomplete_review':
      return t(
        'videoStudio.producerIncompleteReview',
        'Orca could not complete the local media check. Verify FFmpeg and FFprobe on the project host.'
      )
    case 'video_studio_producer_technical_review_failed':
      return t(
        'videoStudio.producerReviewFailed',
        'The render failed its technical checks. Inspect the findings and render another draft.'
      )
    default:
      return mapGenerationMediaError(t, code)
  }
}

export function mapProductionRpcError(t: Translate, reason: unknown): string {
  const code = reason instanceof RuntimeRpcCallError ? reason.code : undefined
  const localCode = reason instanceof Error ? reason.message : undefined
  const auto3dError = mapAuto3dError(t, code ?? localCode)
  if (auto3dError) {
    return auto3dError
  }
  if (
    code === 'video_studio_motion_package_preview_unavailable' ||
    localCode === 'video_studio_motion_package_preview_unavailable'
  ) {
    return t(
      'videoStudio.motionPackagePreviewUnavailable',
      'Orca could not load this package preview.'
    )
  }
  if (code === 'video_studio_invalid_path') {
    return t(
      'videoStudio.invalidProjectPath',
      'Choose a path inside the project and check that package files stay inside their folder.'
    )
  }
  if (code === 'video_studio_motion_package_invalid') {
    return t(
      'videoStudio.motionPackageInvalid',
      'Check the manifest and its SHA-256 inventory. Packages can contain up to 256 listed files and 32 MB.'
    )
  }
  if (code === 'video_studio_motion_package_file_missing') {
    return t(
      'videoStudio.motionPackageFileMissing',
      'The package folder is missing motion-package.json or a file listed in its inventory.'
    )
  }
  if (
    code === 'video_studio_motion_package_hash_mismatch' ||
    localCode === 'video_studio_motion_package_hash_mismatch'
  ) {
    return t(
      'videoStudio.motionPackageHashMismatch',
      'A package file differs from its SHA-256 checksum. Check the source package and retry.'
    )
  }
  if (code === 'video_studio_storyboard_build_conflict') {
    return t(
      'videoStudio.storyboardBuildConflict',
      'The composition has custom edits. Keep a copy before rebuilding the storyboard.'
    )
  }
  if (code === 'video_studio_storyboard_build_invalid') {
    return t(
      'videoStudio.storyboardBuildInvalid',
      'Add storyboard frames with valid durations and choose HyperFrames for each frame.'
    )
  }
  if (code === 'video_studio_storyboard_asset_unsupported') {
    return t(
      'videoStudio.storyboardAssetUnsupported',
      'A storyboard asset is missing or unsupported. Choose a registered image asset.'
    )
  }
  if (code === 'video_studio_storyboard_motion_unsupported') {
    return t(
      'videoStudio.storyboardMotionUnsupported',
      'Choose a motion preset with a HyperFrames implementation.'
    )
  }
  if (code === 'video_studio_storyboard_motion_path_missing') {
    return t(
      'videoStudio.storyboardMotionPathMissing',
      'Add an asset state with a path for each flow or line-draw preset in the scene.'
    )
  }
  if (code === 'video_studio_storyboard_audio_invalid') {
    return t(
      'videoStudio.storyboardAudioInvalid',
      'Choose a readable WAV or MP3 file under assets/audio/ in the project.'
    )
  }
  if (code === 'video_studio_storyboard_audio_probe_missing') {
    return t(
      'videoStudio.storyboardAudioProbeMissing',
      'Install FFprobe on the project host to use storyboard audio.'
    )
  }
  if (code === 'video_studio_storyboard_audio_too_long') {
    return t(
      'videoStudio.storyboardAudioTooLong',
      'A narration file exceeds its scene duration. Increase the scene duration or shorten the audio.'
    )
  }
  if (code === 'video_studio_storyboard_mix_invalid') {
    return t(
      'videoStudio.storyboardMixInvalid',
      'Save valid audio mix settings before building the storyboard.'
    )
  }
  if (code === 'video_studio_tts_dependencies_missing') {
    return t(
      'videoStudio.ttsDependenciesMissing',
      'On the project host, configure Python with kokoro-onnx and soundfile, then try again.'
    )
  }
  if (code === 'video_studio_tts_failed') {
    return t(
      'videoStudio.ttsFailed',
      'Local speech generation failed. Check the Kokoro runtime on the project host.'
    )
  }
  if (code === 'video_studio_tts_invalid_scene') {
    return t(
      'videoStudio.ttsInvalidScene',
      'Enter up to 1,000 characters of narration and a valid scene duration.'
    )
  }
  if (code === 'video_studio_voice_profile_invalid') {
    return t(
      'videoStudio.voiceProfileInvalid',
      'Save a valid voice profile before generating narration.'
    )
  }
  if (code === 'video_studio_hyperframes_version_unverified') {
    return t(
      'videoStudio.hyperframesVersionUnverified',
      'Install HyperFrames 0.9.94 on the host, then recheck the render engine.'
    )
  }
  if (code === 'video_studio_validation_required') {
    return t(
      'videoStudio.validationRequiredError',
      'Run a complete check before rendering this composition.'
    )
  }
  if (code === 'video_studio_engine_unavailable') {
    return t(
      'videoStudio.engineUnavailableError',
      'This render engine is unavailable on the host computer.'
    )
  }
  if (code === 'video_studio_job_already_running') {
    return t(
      'videoStudio.jobAlreadyRunningError',
      'A check or render job is already running for this project.'
    )
  }
  if (code === 'video_studio_render_not_found' || code === 'video_studio_render_file_missing') {
    return t('videoStudio.renderMissingError', 'The rendered video file could not be found.')
  }
  if (code === 'video_studio_execution_approval_required') {
    return t(
      'videoStudio.executionApprovalRequiredError',
      'Approve execution for this composition before running Chrome check, preview, or render.'
    )
  }
  if (code === 'video_studio_file_conflict') {
    return t(
      'videoStudio.fileConflictError',
      'Project files changed on disk. Reload the latest state and try again.'
    )
  }
  if (code === 'video_studio_style_readonly') {
    return t(
      'videoStudio.styleReadonlyError',
      'Built-in presets are read-only. Duplicate to your Host Library before saving changes.'
    )
  }
  if (code === 'video_studio_asset_in_use') {
    return t(
      'videoStudio.assetInUseError',
      'This asset is referenced by scenes or HTML/JS files. Use force removal to detach it.'
    )
  }
  if (code === 'video_studio_scene_not_found') {
    return t('videoStudio.sceneNotFoundError', 'This storyboard frame no longer exists on disk.')
  }
  if (code === 'video_studio_style_not_found') {
    return t('videoStudio.styleNotFoundError', 'The selected style profile could not be found.')
  }
  return t('videoStudio.productionActionFailed', 'The video engine could not complete this action.')
}
