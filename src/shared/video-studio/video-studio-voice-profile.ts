import * as z from 'zod'

export const VIDEO_STUDIO_KOKORO_VOICES = [
  { id: 'af_heart', name: 'Heart', locale: 'en-US' },
  { id: 'af_nova', name: 'Nova', locale: 'en-US' },
  { id: 'af_sky', name: 'Sky', locale: 'en-US' },
  { id: 'am_adam', name: 'Adam', locale: 'en-US' },
  { id: 'am_michael', name: 'Michael', locale: 'en-US' },
  { id: 'bf_emma', name: 'Emma', locale: 'en-GB' },
  { id: 'bf_isabella', name: 'Isabella', locale: 'en-GB' },
  { id: 'bm_george', name: 'George', locale: 'en-GB' },
  { id: 'ef_dora', name: 'Dora', locale: 'es' },
  { id: 'ff_siwis', name: 'Siwis', locale: 'fr-FR' },
  { id: 'jf_alpha', name: 'Alpha', locale: 'ja' },
  { id: 'zf_xiaobei', name: 'Xiaobei', locale: 'zh' }
] as const

export const VoiceProfileSchema = z.strictObject({
  voice: z.enum(VIDEO_STUDIO_KOKORO_VOICES.map(({ id }) => id)),
  speed: z.number().min(0.5).max(2)
})
export type VoiceProfile = z.infer<typeof VoiceProfileSchema>

export const DEFAULT_VIDEO_STUDIO_VOICE: VoiceProfile = { voice: 'af_heart', speed: 1 }
export const VIDEO_STUDIO_TTS_TEXT_LIMIT = 1000
