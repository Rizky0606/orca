import { Sparkles } from 'lucide-react'
import { useId, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'
import { useTranslate } from '@/i18n/use-translate'
import type { VideoStudioGeneration } from '../../../../shared/video-studio/video-studio-generation-contract'
import type { VideoStudioCompositionState } from '../../../../shared/video-studio/video-studio-rpc-contract'

export function VideoStudioGenerationForm({
  models,
  bots,
  vision,
  disabled,
  onGenerate
}: {
  models: string[]
  bots?: VideoStudioCompositionState['producerBots']
  vision?: VideoStudioCompositionState['creativeVision']
  editableIdea?: boolean
  initialIdea?: string
  disabled: boolean
  onGenerate: (generation: VideoStudioGeneration) => void
}) {
  const t = useTranslate()
  const visionQaId = useId()
  const [visionQaEnabled, setVisionQaEnabled] = useState(true)
  const botId = bots?.[0]?.id
  const modelId = botId ? undefined : models[0]
  const missingProducer = bots !== undefined && bots.length === 0 && models.length === 0
  const canGenerate = !disabled && !missingProducer

  return (
    <div className="grid min-w-0 justify-items-start gap-2">
      <Button
        type="button"
        className="min-h-11 @lg:min-h-9"
        disabled={!canGenerate}
        onClick={() =>
          onGenerate({
            ...(botId ? { botId } : modelId ? { modelId } : {}),
            idea: { mode: 'auto' },
            ...(vision && visionQaEnabled ? { visionConsent: vision.identity } : {})
          })
        }
      >
        <Sparkles aria-hidden="true" className="size-4" />
        {t('videoStudio.autoGenerateVideo', 'Auto Generate Video')}
      </Button>
      {vision ? (
        <div className="flex items-center gap-2">
          <Checkbox
            id={visionQaId}
            checked={visionQaEnabled}
            disabled={!canGenerate}
            onCheckedChange={(checked) => setVisionQaEnabled(checked === true)}
          />
          <Label htmlFor={visionQaId} variant="settings" className="font-normal">
            {t(
              'videoStudio.visionQaSelfReview',
              'Visual QA self-review ({{modelId}} · {{provider}})',
              {
                modelId: vision.modelId,
                provider: vision.provider
              }
            )}
          </Label>
        </div>
      ) : null}
      {missingProducer ? (
        <p className="text-xs text-muted-foreground">
          {t(
            'videoStudio.createProducerBot',
            'In Bots, create a Video Producer using the Video Producer template, then refresh this project.'
          )}
        </p>
      ) : null}
    </div>
  )
}
