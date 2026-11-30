import type { Translate } from '@/i18n/use-translate'
import type { VideoStudioRenderRecord } from '../../../../shared/video-studio/video-studio-project'
import type { VideoStudioRenderFinding } from '../../../../shared/video-studio/video-studio-render-review'

export function describeVideoStudioRenderFinding(
  t: Translate,
  code: VideoStudioRenderFinding['code']
): string {
  switch (code) {
    case 'probe_unavailable':
      return t(
        'videoStudio.reviewProbeUnavailable',
        'Media metadata could not be checked. Recheck FFprobe on the project host.'
      )
    case 'unreadable_output':
      return t(
        'videoStudio.reviewUnreadable',
        'FFprobe could not read this MP4. Inspect the render logs and render again.'
      )
    case 'missing_video':
      return t(
        'videoStudio.reviewMissingVideo',
        'The MP4 has no video track. Check the composition entry and render again.'
      )
    case 'missing_duration':
      return t(
        'videoStudio.reviewMissingDuration',
        'The MP4 has no valid duration. Check the composition timeline and render again.'
      )
    case 'duration_mismatch':
      return t(
        'videoStudio.reviewDurationMismatch',
        'The MP4 duration differs from the composition. Review the scene durations and render range.'
      )
    case 'video_ends_early':
      return t(
        'videoStudio.reviewVideoEndsEarly',
        'The video track ends before the MP4. Check the final scene and any audio that continues beyond it.'
      )
    case 'frame_rate_mismatch':
      return t(
        'videoStudio.reviewFpsMismatch',
        'The output frame rate differs from the project. Check the FPS setting and render again.'
      )
    case 'sampling_unavailable':
      return t(
        'videoStudio.reviewSamplingUnavailable',
        'A media sample could not be checked. Recheck FFmpeg on the project host.'
      )
    case 'decode_failed':
      return t(
        'videoStudio.reviewDecodeFailed',
        'FFmpeg could not decode this sample. Check the source media and render logs.'
      )
    case 'dark_segment':
      return t(
        'videoStudio.reviewDarkSegment',
        'A nearly black segment was found. Check whether the background or transition is intentional.'
      )
    case 'static_segment':
      return t(
        'videoStudio.reviewStaticSegment',
        'A nearly static segment was found. Check whether this shot should move.'
      )
    case 'silent_segment':
      return t(
        'videoStudio.reviewSilentSegment',
        'A quiet audio segment was found. Check the narration timing and audio mix.'
      )
  }
}

export function formatVideoStudioRepairBrief(
  t: Translate,
  render: VideoStudioRenderRecord
): string {
  const sourceStart = render.sourceStartSeconds ?? 0
  const findings =
    render.review?.findings.map((finding) => {
      const message = describeVideoStudioRenderFinding(t, finding.code)
      return finding.startSeconds === undefined
        ? message
        : t(
            'videoStudio.repairTiming',
            '{{output}}s in the MP4, {{source}}s in the source composition. {{message}}',
            {
              output: finding.startSeconds.toFixed(2),
              source: (sourceStart + finding.startSeconds).toFixed(2),
              message
            }
          )
    }) ?? []

  return [
    t('videoStudio.renderReviewFile', 'Review {{file}} in this Video Studio project.', {
      file: `renders/${render.fileName}`
    }),
    t(
      'videoStudio.repairSourceWindow',
      'Source composition starts at {{start}}s. Recorded MP4 duration is {{duration}}s.',
      {
        start: sourceStart.toFixed(2),
        duration: render.durationSeconds.toFixed(2)
      }
    ),
    '',
    ...findings.map((message) => `- ${message}`),
    '',
    t(
      'videoStudio.repairRenderInstructions',
      'Inspect the corresponding storyboard or composition. Fix confirmed issues, then run a complete check and a draft render.'
    ),
    t(
      'videoStudio.repairPreserveProject',
      'Preserve the project style, asset references, and locked storyboard sections. Make one focused repair and report the changed files and remaining findings.'
    )
  ].join('\n')
}
