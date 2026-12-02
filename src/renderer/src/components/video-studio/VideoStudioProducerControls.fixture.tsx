import { defineFixture } from '../../component-fixtures/component-fixture'
import { VideoStudioGenerationForm } from './VideoStudioGenerationForm'
import { VideoStudioProducerDraftReview } from './VideoStudioProducerDraftReview'

const noop = () => {}
const renderedRecord = {
  id: 'render-1',
  engine: 'hyperframes' as const,
  fileName: 'render-1.mp4',
  durationSeconds: 8,
  width: 1080,
  height: 1920,
  fps: 24,
  sizeBytes: 524_700,
  createdAt: Date.parse('2026-11-23T10:00:00Z')
}
export const producerGeneration = defineFixture({
  width: 430,
  render: () => (
    <VideoStudioGenerationForm
      editableIdea
      initialIdea="Why do sticky notes peel cleanly?"
      models={[]}
      bots={[{ id: 'producer', name: 'Studio Producer' }]}
      vision={{ identity: 'fixture', modelId: 'vision-model', provider: 'vision.example' }}
      disabled={false}
      onGenerate={noop}
    />
  )
})

export const producerReview = defineFixture({
  width: 430,
  render: () => (
    <VideoStudioProducerDraftReview
      draft={{
        ...renderedRecord,
        quality: 'draft',
        producer: {
          kind: 'draft',
          revision: 'fixture',
          creative: 'revision',
          findings: [
            { sceneId: 'scene-1', atSeconds: 5.9, message: 'The free edge curls out of frame.' }
          ]
        }
      }}
      fingerprint="fixture"
      canRender
      onPlay={noop}
      onApprove={noop}
    />
  )
})
