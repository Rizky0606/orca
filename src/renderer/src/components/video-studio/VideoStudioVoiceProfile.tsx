import { useId, useState } from 'react'
import { Button } from '@/components/ui/button'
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
  DEFAULT_VIDEO_STUDIO_VOICE,
  VIDEO_STUDIO_KOKORO_VOICES,
  VoiceProfileSchema,
  type VoiceProfile
} from '../../../../shared/video-studio/video-studio-voice-profile'

export function VideoStudioVoiceProfile({
  profile,
  disabled,
  onSave
}: {
  profile?: VoiceProfile
  disabled: boolean
  onSave: (profile: VoiceProfile) => Promise<boolean>
}) {
  const t = useTranslate()
  const id = useId()
  const initial = profile ?? DEFAULT_VIDEO_STUDIO_VOICE
  const [voice, setVoice] = useState<string>(initial.voice)
  const [speed, setSpeed] = useState(String(initial.speed))
  const draft = VoiceProfileSchema.safeParse({ voice, speed: Number(speed) })
  const changed = !profile || voice !== initial.voice || Number(speed) !== initial.speed

  return (
    <form
      className="grid gap-2 border-t border-border pt-4"
      onSubmit={(event) => {
        event.preventDefault()
        if (!disabled && draft.success && changed) {
          void onSave(draft.data)
        }
      }}
    >
      <h4 className="text-sm font-semibold">{t('videoStudio.voiceProfile', 'Voice profile')}</h4>
      <div className="flex flex-wrap items-end gap-3">
        <div className="grid min-w-36 flex-1 gap-1.5">
          <Label htmlFor={`${id}-voice`}>{t('videoStudio.voicePreset', 'Narrator')}</Label>
          <Select value={voice} onValueChange={setVoice} disabled={disabled}>
            <SelectTrigger id={`${id}-voice`}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {VIDEO_STUDIO_KOKORO_VOICES.map((item) => (
                <SelectItem key={item.id} value={item.id}>
                  {item.name} · {item.locale}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="grid w-28 gap-1.5">
          <Label htmlFor={`${id}-speed`}>{t('videoStudio.voiceSpeed', 'Speech speed')}</Label>
          <Input
            id={`${id}-speed`}
            type="number"
            min="0.5"
            max="2"
            step="any"
            value={speed}
            disabled={disabled}
            onChange={(event) => setSpeed(event.currentTarget.value)}
          />
        </div>
        <Button
          type="submit"
          size="sm"
          variant="outline"
          disabled={disabled || !changed || !draft.success}
        >
          {t('videoStudio.saveVoiceProfile', 'Save voice profile')}
        </Button>
      </div>
    </form>
  )
}
