import { useId, useState } from 'react'
import { Box } from 'lucide-react'
import { Button } from '@/components/ui/button'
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

export function VideoStudioGenerationForm({
  models,
  editableIdea,
  initialIdea,
  disabled,
  onGenerate
}: {
  models: string[]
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
  const [selected, setSelected] = useState('')
  const modelId = models.includes(selected) ? selected : models[0]
  const idea: VideoStudioGeneration['idea'] = editableIdea
    ? mode === 'manual'
      ? { mode, text: manual.trim() }
      : { mode, theme: theme.trim() || undefined }
    : undefined
  const canGenerate = !disabled && Boolean(modelId) && !(idea?.mode === 'manual' && !idea.text)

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
          <Label htmlFor={`${prefix}-model`}>{t('videoStudio.generationModel', 'AI model')}</Label>
          <Select
            value={modelId ?? ''}
            onValueChange={setSelected}
            disabled={disabled || !models.length}
          >
            <SelectTrigger id={`${prefix}-model`}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {models.map((id) => (
                <SelectItem key={id} value={id}>
                  {id}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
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
              'videoStudio.generationWebResearch',
              'The host searches public web sources and sends research context to the selected model. Edge TTS receives the narration text.'
            )}
          </p>
        </div>
      ) : null}
      <Button
        type="button"
        className="justify-self-start"
        disabled={!canGenerate}
        onClick={() => onGenerate({ modelId, idea })}
      >
        <Box aria-hidden="true" />
        {t('videoStudio.autoGenerateVideo', 'Auto Generate Video')}
      </Button>
    </div>
  )
}
