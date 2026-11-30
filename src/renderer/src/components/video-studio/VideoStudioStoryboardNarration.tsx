import { useId, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { useTranslate } from '@/i18n/use-translate'
import type { SceneSpec } from '../../../../shared/video-studio/video-studio-storyboard-contract'
import type { VideoStudioInspectorController } from './video-studio-inspector-types'

export function VideoStudioStoryboardNarration({
  frame,
  busy,
  patchFrame,
  synthesizeNarration
}: {
  frame: SceneSpec
  busy: boolean
  patchFrame: VideoStudioInspectorController['patchFrame']
  synthesizeNarration: VideoStudioInspectorController['synthesizeNarration']
}) {
  const t = useTranslate()
  const id = useId()
  const [voiceover, setVoiceover] = useState(frame.voiceover ?? '')
  const [voiceoverFile, setVoiceoverFile] = useState(frame.voiceoverFile ?? '')
  const [generating, setGenerating] = useState(false)
  const changed =
    voiceover.trim() !== (frame.voiceover ?? '') ||
    voiceoverFile.trim() !== (frame.voiceoverFile ?? '')

  return (
    <details className="min-w-0">
      <summary className="w-fit cursor-pointer font-medium text-muted-foreground">
        {t('videoStudio.editNarration', 'Edit narration and captions')}
      </summary>
      <form
        className="grid min-w-0 gap-2 pt-3"
        onSubmit={(event) => {
          event.preventDefault()
          if (changed && !busy) {
            void patchFrame(frame.sceneId, {
              voiceover: voiceover.trim(),
              voiceoverFile: voiceoverFile.trim()
            })
          }
        }}
      >
        <Label htmlFor={`${id}-voiceover`}>
          {t('videoStudio.narrationCaption', 'Narration text')}
        </Label>
        <Textarea
          id={`${id}-voiceover`}
          rows={2}
          value={voiceover}
          disabled={busy}
          onChange={(event) => setVoiceover(event.currentTarget.value)}
        />
        <Label htmlFor={`${id}-file`}>
          {t('videoStudio.narrationAudio', 'Narration audio file')}
        </Label>
        <Input
          id={`${id}-file`}
          variant="code"
          aria-describedby={`${id}-file-help`}
          value={voiceoverFile}
          maxLength={512}
          disabled={busy}
          onChange={(event) => setVoiceoverFile(event.currentTarget.value)}
        />
        <p id={`${id}-file-help`} className="text-muted-foreground">
          {t(
            'videoStudio.narrationAudioHelp',
            'Optional. Enter a project-relative WAV or MP3 path under assets/audio/.'
          )}
        </p>
        <div className="flex flex-wrap gap-2">
          <Button type="submit" size="sm" variant="outline" disabled={busy || !changed}>
            {t('videoStudio.saveNarration', 'Save narration')}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={
              busy || generating || changed || !voiceover.trim() || frame.engine !== 'hyperframes'
            }
            onClick={() => {
              setGenerating(true)
              void synthesizeNarration(frame.sceneId).finally(() => setGenerating(false))
            }}
          >
            {generating
              ? t('videoStudio.generatingNarration', 'Generating narration…')
              : t('videoStudio.generateNarration', 'Generate local narration')}
          </Button>
        </div>
      </form>
    </details>
  )
}
