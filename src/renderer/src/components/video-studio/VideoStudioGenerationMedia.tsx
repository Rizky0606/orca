import { useId, useState } from 'react'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { useTranslate } from '@/i18n/use-translate'
import {
  VIDEO_STUDIO_GEMINI_VOICES,
  type VideoStudioGeneration
} from '../../../../shared/video-studio/video-studio-generation-contract'

export function VideoStudioGenerationMedia({
  localReferences,
  disabled,
  narration,
  setNarration,
  setReferences,
  setReferencesValid
}: {
  localReferences: boolean
  disabled: boolean
  narration: NonNullable<VideoStudioGeneration['narration']>
  setNarration: (value: NonNullable<VideoStudioGeneration['narration']>) => void
  setReferences: (value: string[]) => void
  setReferencesValid: (value: boolean) => void
}) {
  const t = useTranslate()
  const id = useId()
  const [selectionFailed, setSelectionFailed] = useState(false)
  return (
    <div className="grid min-w-0 gap-3">
      <div className="grid min-w-0 gap-3 @sm:grid-cols-2">
        <div className="grid gap-1.5">
          <Label htmlFor={`${id}-narrator`}>
            {t('videoStudio.narrationProvider', 'Narration')}
          </Label>
          <Select
            value={narration.provider}
            disabled={disabled}
            onValueChange={(provider) =>
              setNarration(
                provider === 'gemini'
                  ? { provider, voice: 'Charon' }
                  : provider === 'kokoro'
                    ? { provider: 'kokoro' }
                    : { provider: 'edge' }
              )
            }
          >
            <SelectTrigger id={`${id}-narrator`}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="gemini">
                {t('videoStudio.geminiSpeechProvider', 'Google AI Studio (Gemini TTS)')}
              </SelectItem>
              <SelectItem value="edge">
                {t('videoStudio.edgeSpeechProvider', 'Microsoft Edge TTS')}
              </SelectItem>
              <SelectItem value="kokoro">
                {t('videoStudio.kokoroSpeechProvider', 'Kokoro (local TTS)')}
              </SelectItem>
            </SelectContent>
          </Select>
        </div>
        {narration.provider === 'gemini' ? (
          <div className="grid gap-1.5">
            <Label htmlFor={`${id}-voice`}>{t('videoStudio.narrationVoice', 'Voice')}</Label>
            <Select
              value={narration.voice ?? 'Charon'}
              disabled={disabled}
              onValueChange={(value) => {
                const voice = VIDEO_STUDIO_GEMINI_VOICES.find((candidate) => candidate === value)
                if (voice) {
                  setNarration({ provider: 'gemini', voice })
                }
              }}
            >
              <SelectTrigger id={`${id}-voice`}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {VIDEO_STUDIO_GEMINI_VOICES.map((voice) => (
                  <SelectItem key={voice} value={voice}>
                    {voice}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        ) : null}
      </div>
      <p className="text-xs text-muted-foreground">
        {narration.provider === 'gemini'
          ? t(
              'videoStudio.geminiNarrationDisclosure',
              'Gemini receives the narration text. Word timing is extracted on the render host.'
            )
          : narration.provider === 'kokoro'
            ? t(
                'videoStudio.kokoroNarrationDisclosure',
                'Kokoro synthesizes speech locally on the render host.'
              )
            : t(
                'videoStudio.edgeNarrationDisclosure',
                'Microsoft Edge TTS receives the narration text.'
              )}
      </p>
      {localReferences ? (
        <div className="grid gap-1.5">
          <Label htmlFor={`${id}-reference`}>
            {t('videoStudio.motionReferenceFiles', 'Motion references (optional)')}
          </Label>
          <Input
            id={`${id}-reference`}
            type="file"
            accept=".mp4,video/mp4"
            multiple
            disabled={disabled}
            aria-describedby={`${id}-reference-help`}
            aria-invalid={selectionFailed}
            onChange={(event) => {
              const files = Array.from(event.currentTarget.files ?? [])
              const paths = files.map((file) => window.api?.fs.getPathForFile?.(file) ?? '')
              const invalid =
                files.length > 2 ||
                files.some((file) => !/\.mp4$/i.test(file.name)) ||
                paths.some((path) => !path)
              setSelectionFailed(invalid)
              setReferencesValid(!invalid)
              setReferences(invalid ? [] : paths)
            }}
          />
          <p id={`${id}-reference-help`} className="text-xs text-muted-foreground">
            {selectionFailed
              ? t(
                  'videoStudio.invalidMotionReferenceSelection',
                  'Choose one or two local MP4 files.'
                )
              : t(
                  'videoStudio.motionReferencePrivacy',
                  'Choose up to two MP4s. Files stay local; the producer receives only timing measurements.'
                )}
          </p>
        </div>
      ) : null}
    </div>
  )
}
