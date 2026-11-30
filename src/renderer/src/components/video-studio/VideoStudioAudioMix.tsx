import { useId, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useTranslate } from '@/i18n/use-translate'
import {
  DEFAULT_STORYBOARD_AUDIO_MIX,
  StoryboardAudioMixSchema,
  storyboardAudioFormat,
  type StoryboardAudioMix
} from '../../../../shared/video-studio/video-studio-audio-mix'

function percent(volume: number): string {
  return String(Number((volume * 100).toFixed(6)))
}

export function VideoStudioAudioMix({
  mix,
  disabled,
  onSave
}: {
  mix?: StoryboardAudioMix
  disabled: boolean
  onSave: (mix: StoryboardAudioMix) => Promise<boolean>
}) {
  const t = useTranslate()
  const id = useId()
  const initial = mix ?? DEFAULT_STORYBOARD_AUDIO_MIX
  const [musicFile, setMusicFile] = useState(initial.musicFile ?? '')
  const [musicVolume, setMusicVolume] = useState(percent(initial.musicVolume))
  const [narrationVolume, setNarrationVolume] = useState(percent(initial.narrationVolume))
  const [duckDuringNarration, setDuckDuringNarration] = useState(initial.duckDuringNarration)
  const musicPath = musicFile.trim()
  const invalidPath = musicPath.length > 0 && !storyboardAudioFormat(musicPath)
  const draft = StoryboardAudioMixSchema.safeParse({
    musicFile: musicPath || undefined,
    musicVolume: musicVolume ? Number(musicVolume) / 100 : Number.NaN,
    narrationVolume: narrationVolume ? Number(narrationVolume) / 100 : Number.NaN,
    duckDuringNarration
  })
  const changed =
    !mix ||
    musicPath !== (initial.musicFile ?? '') ||
    musicVolume !== percent(initial.musicVolume) ||
    narrationVolume !== percent(initial.narrationVolume) ||
    duckDuringNarration !== initial.duckDuringNarration

  return (
    <form
      aria-labelledby={`${id}-heading`}
      className="grid gap-3 border-t border-border pt-4"
      onSubmit={(event) => {
        event.preventDefault()
        if (!disabled && changed && draft.success) {
          void onSave(draft.data)
        }
      }}
    >
      <h4 id={`${id}-heading`} className="text-sm font-semibold">
        {t('videoStudio.audioMix', 'Audio mix')}
      </h4>
      <div className="grid min-w-0 gap-1.5">
        <Label htmlFor={`${id}-music`}>
          {t('videoStudio.backgroundMusic', 'Background music')}
        </Label>
        <Input
          id={`${id}-music`}
          value={musicFile}
          maxLength={512}
          aria-invalid={invalidPath}
          aria-describedby={`${id}-music-help`}
          disabled={disabled}
          onChange={(event) => setMusicFile(event.currentTarget.value)}
        />
        <p id={`${id}-music-help`} className="text-xs text-muted-foreground">
          {t(
            'videoStudio.backgroundMusicHelp',
            'Optional WAV or MP3 path under assets/audio/ in this project.'
          )}
        </p>
      </div>
      <div className="flex flex-wrap gap-3">
        {[
          {
            id: `${id}-narration-volume`,
            label: t('videoStudio.narrationVolume', 'Narration volume (%)'),
            value: narrationVolume,
            set: setNarrationVolume
          },
          {
            id: `${id}-music-volume`,
            label: t('videoStudio.musicVolume', 'Music volume (%)'),
            value: musicVolume,
            set: setMusicVolume
          }
        ].map((field) => (
          <div className="grid gap-1.5" key={field.id}>
            <Label htmlFor={field.id}>{field.label}</Label>
            <Input
              id={field.id}
              type="number"
              min="0"
              max="100"
              step="any"
              required
              className="w-28"
              value={field.value}
              disabled={disabled}
              onChange={(event) => field.set(event.currentTarget.value)}
            />
          </div>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Checkbox
          id={`${id}-duck`}
          checked={duckDuringNarration}
          disabled={disabled}
          onCheckedChange={(checked) => setDuckDuringNarration(checked === true)}
        />
        <Label htmlFor={`${id}-duck`}>
          {t('videoStudio.duckDuringNarration', 'Lower music during narration')}
        </Label>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="submit"
          size="sm"
          variant="outline"
          className="min-h-11 @lg:min-h-8"
          disabled={disabled || !changed || !draft.success}
        >
          {t('videoStudio.saveAudioMix', 'Save audio mix')}
        </Button>
        <p className="text-xs text-muted-foreground">
          {t('videoStudio.applyAudioMix', 'Build from storyboard to apply saved settings.')}
        </p>
      </div>
    </form>
  )
}
