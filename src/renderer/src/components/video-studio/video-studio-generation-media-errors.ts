import type { Translate } from '@/i18n/use-translate'

export function mapGenerationMediaError(
  t: Translate,
  code: string | undefined
): string | undefined {
  switch (code) {
    case 'video_studio_auto_3d_media_missing':
      return t(
        'videoStudio.generationMediaToolsMissing',
        'Install FFmpeg and FFprobe on the project host, then retry.'
      )
    case 'video_studio_gemini_key_missing':
      return t(
        'videoStudio.geminiKeyMissing',
        'Set GEMINI_API_KEY on the render host and restart Orca.'
      )
    case 'video_studio_gemini_key_rejected':
      return t(
        'videoStudio.geminiKeyRejected',
        'Google rejected the render host’s Gemini key. Check it in Google AI Studio.'
      )
    case 'video_studio_gemini_quota':
      return t(
        'videoStudio.geminiQuotaError',
        'Google limited the Gemini speech request. Check the project quota in Google AI Studio.'
      )
    case 'video_studio_gemini_whisper_missing':
      return t(
        'videoStudio.geminiWhisperMissing',
        'Install whisper-cli and set ORCA_VIDEO_STUDIO_WHISPER_MODEL to an absolute multilingual model path on the render host.'
      )
    case 'video_studio_gemini_voice_failed':
      return t(
        'videoStudio.geminiSpeechFailed',
        'Gemini did not return usable narration. Check the Google AI Studio project and retry.'
      )
    case 'video_studio_gemini_alignment_failed':
      return t(
        'videoStudio.geminiAlignmentFailed',
        'Orca could not align the spoken take to the script. Retry, or spell out unusual names and numbers in the brief.'
      )
    case 'video_studio_reference_invalid_file':
    case 'video_studio_reference_too_many_files':
      return t(
        'videoStudio.motionReferenceInvalid',
        'Choose one or two local MP4 files, up to 256 MiB each.'
      )
    case 'video_studio_reference_tools_unavailable':
      return t(
        'videoStudio.motionReferenceToolsMissing',
        'Install FFmpeg and FFprobe on the project host to analyze reference videos.'
      )
    case 'video_studio_reference_invalid_metadata':
    case 'video_studio_reference_analysis_failed':
      return t(
        'videoStudio.motionReferenceAnalysisFailed',
        'Orca could not analyze a reference clip. Check that the MP4 plays locally, or choose a shorter clip.'
      )
    default:
      return undefined
  }
}
