import { useId, useState } from 'react'
import { Box } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { useTranslate } from '@/i18n/use-translate'
import type { VideoStudioGeneration } from '../../../../shared/video-studio/video-studio-generation-contract'
import type { VideoStudioCompositionState } from '../../../../shared/video-studio/video-studio-rpc-contract'
import { VideoStudioGenerationMedia } from './VideoStudioGenerationMedia'

export function VideoStudioGenerationForm({
  models,
  bots,
  vision,
  editableIdea,
  initialIdea,
  disabled,
  onGenerate
}: {
  models: string[]
  bots: VideoStudioCompositionState['producerBots']
  vision: VideoStudioCompositionState['creativeVision']
  editableIdea: boolean
  initialIdea: string
  disabled: boolean
  onGenerate: (generation: VideoStudioGeneration) => void
}) {
  const t = useTranslate()
  const prefix = useId()
  const [mode, setMode] = useState<'manual' | 'auto'>('manual')
  const [manual, setManual] = useState(initialIdea.slice(0, 1500))
  const [theme, setTheme] = useState('')
  const [selectedTarget, setSelectedTarget] = useState('')
  const [consent, setConsent] = useState<string>()
  const [narration, setNarration] = useState<NonNullable<VideoStudioGeneration['narration']>>({
    provider: 'gemini',
    voice: 'Charon'
  })
  const [references, setReferences] = useState<string[]>([])
  const [referencesValid, setReferencesValid] = useState(true)
  const producerChoices = [
    ...(bots ?? []).map(({ id, name }) => ({
      value: `bot:${id}`,
      label: name,
      botId: id,
      modelId: undefined as string | undefined
    })),
    ...models.map((id) => ({
      value: `model:${id}`,
      label: bots ? `${id} (${t('videoStudio.hostModelOption', 'Host model')})` : id,
      botId: undefined as string | undefined,
      modelId: id
    }))
  ]
  const activeChoice =
    producerChoices.find((choice) => choice.value === selectedTarget) ?? producerChoices[0]
  const botId = activeChoice?.botId
  const modelId = activeChoice?.modelId
  const idea: VideoStudioGeneration['idea'] = editableIdea
    ? mode === 'manual'
      ? { mode, text: manual.trim() }
      : { mode, theme: theme.trim() || undefined }
    : undefined
  const canGenerate =
    !disabled &&
    referencesValid &&
    Boolean(botId || modelId) &&
    !(idea?.mode === 'manual' && !idea.text)

  return (
    <div className="grid min-w-0 gap-3">
      <div className="grid min-w-0 gap-3 @sm:grid-cols-2">
        {editableIdea ? (
          <div className="grid min-w-0 gap-1.5">
            <Label htmlFor={`${prefix}-idea-mode`}>
              {t('videoStudio.generationIdeaMode', 'Idea source')}
            </Label>
            <Select
              value={mode}
              disabled={disabled}
              onValueChange={(value) => setMode(value === 'auto' ? 'auto' : 'manual')}
            >
              <SelectTrigger id={`${prefix}-idea-mode`}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="manual">
                  {t('videoStudio.generationManualIdea', 'Write an idea')}
                </SelectItem>
                <SelectItem value="auto">
                  {t('videoStudio.generationAutomaticIdea', 'Find an idea with AI')}
                </SelectItem>
              </SelectContent>
            </Select>
          </div>
        ) : null}
        <div className="grid min-w-0 gap-1.5">
          <Label htmlFor={`${prefix}-model`}>
            {bots?.length
              ? t('videoStudio.generationProducer', 'Video Producer bot')
              : t('videoStudio.generationModel', 'AI model')}
          </Label>
          <Select
            value={activeChoice?.value ?? ''}
            onValueChange={setSelectedTarget}
            disabled={disabled || !producerChoices.length}
          >
            <SelectTrigger id={`${prefix}-model`}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {producerChoices.map(({ value, label }) => (
                <SelectItem key={value} value={value}>
                  {label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {bots?.length === 0 && !models.length ? (
            <p className="text-xs text-muted-foreground">
              {t(
                'videoStudio.createProducerBot',
                'In Bots, create a Video Producer using the Video Producer template, then refresh this project.'
              )}
            </p>
          ) : null}
        </div>
      </div>
      {editableIdea ? (
        <div className="grid gap-1.5">
          <Label htmlFor={`${prefix}-idea`}>
            {mode === 'manual'
              ? t('videoStudio.generationIdea', 'Video idea')
              : t('videoStudio.generationTheme', 'Theme (optional)')}
          </Label>
          <Textarea
            id={`${prefix}-idea`}
            rows={3}
            maxLength={1500}
            disabled={disabled}
            value={mode === 'manual' ? manual : theme}
            onChange={(event) =>
              (mode === 'manual' ? setManual : setTheme)(event.currentTarget.value)
            }
          />
          <p className="text-xs text-muted-foreground">
            {t(
              'videoStudio.generationPublicResearch',
              'The host searches public web sources and sends research context to the selected model.'
            )}
          </p>
        </div>
      ) : null}
      <VideoStudioGenerationMedia
        localReferences={bots !== undefined}
        disabled={disabled}
        narration={narration}
        setNarration={setNarration}
        setReferences={setReferences}
        setReferencesValid={setReferencesValid}
      />
      {vision ? (
        <div className="flex items-start gap-2">
          <Checkbox
            id={`${prefix}-vision`}
            disabled={disabled}
            checked={consent === vision.identity}
            onCheckedChange={(checked) =>
              setConsent(checked === true ? vision.identity : undefined)
            }
          />
          <Label variant="dialog" htmlFor={`${prefix}-vision`}>
            {t(
              'videoStudio.consentToVisionReview',
              'Allow {{model}} at {{provider}} to review sample frames and storyboard text for this project. The full video and audio stay on the host.',
              { model: vision.modelId, provider: vision.provider }
            )}
          </Label>
        </div>
      ) : null}
      {!vision || consent !== vision.identity ? (
        <p className="text-xs text-muted-foreground">
          {t(
            'videoStudio.manualCreativeReview',
            'Review the draft before exporting the final video.'
          )}
        </p>
      ) : null}
      <Button
        type="button"
        className="justify-self-start"
        disabled={!canGenerate}
        onClick={() =>
          onGenerate({
            modelId: botId ? undefined : modelId,
            botId,
            idea,
            narration,
            references: references.length ? references : undefined,
            visionConsent: consent === vision?.identity ? consent : undefined
          })
        }
      >
        <Box aria-hidden="true" />
        {t('videoStudio.autoGenerateVideo', 'Auto Generate Video')}
      </Button>
    </div>
  )
}
