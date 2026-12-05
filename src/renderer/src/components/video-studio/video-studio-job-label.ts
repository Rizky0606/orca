import type { Translate } from '@/i18n/use-translate'
import type { VideoStudioRenderJobSnapshot } from '../../../../shared/video-studio/video-studio-rpc-contract'
export function formatJobStage(
  t: Translate,
  job: VideoStudioRenderJobSnapshot,
  isRunning: boolean
): string {
  if (!isRunning && job.stageLabel !== 'producer_review_required') {
    return job.status
  }
  switch (job.stageLabel) {
    case undefined:
      return job.status
    case 'generate_reference':
      return t(
        'videoStudio.analyzingMotionReferences',
        'Measuring the reference videos on this host'
      )
    case 'generate_research':
      return isRunning
        ? t('videoStudio.generatingVideoResearch', 'Researching the video idea')
        : job.status
    case 'generate_analogy':
      return isRunning
        ? t('videoStudio.generatingVideoAnalogy', 'Designing the physical analogy')
        : job.status
    case 'generate_script':
      return isRunning
        ? t('videoStudio.generatingVideoScript', 'Writing and reviewing the beat script')
        : job.status
    case 'generate_idea':
      return isRunning
        ? t('videoStudio.generating3dIdea', 'Writing the idea and script')
        : job.status
    case 'generate_assets':
      return t('videoStudio.producerBuildAssets', 'Creating and registering scene assets')
    case 'generate_motion':
      return t('videoStudio.producerAnimate', 'Animating and editing the scenes')
    case 'producer_render_draft':
      return t('videoStudio.producerRenderDraft', 'Rendering the review draft')
    case 'producer_review_draft':
      return t('videoStudio.producerReviewDraft', 'Reviewing the rendered draft')
    case 'producer_revise':
      return t('videoStudio.producerReviseScenes', 'Revising flagged scenes')
    case 'producer_render_final':
      return t('videoStudio.producerRenderFinal', 'Rendering the final video')
    case 'producer_review_required':
      return t('videoStudio.producerReviewRequired', 'Draft ready for review')
    case 'generate_narration':
      return isRunning ? t('videoStudio.generating3dNarration', 'Generating narration') : job.status
    case 'generate_composition':
      return isRunning
        ? t('videoStudio.generating3dComposition', 'Building the 3D composition')
        : job.status
    case 'generate_check':
      return isRunning
        ? t('videoStudio.checking3dComposition', 'Checking the composition')
        : job.status
    case 'review':
      return isRunning ? t('videoStudio.reviewInProgress', 'Checking rendered media') : job.status
    default:
      return t('videoStudio.jobStatusStage', '{{status}} · {{stage}}', {
        status: job.status,
        stage: job.stageLabel
      })
  }
}
