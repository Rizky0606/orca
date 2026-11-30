import * as z from 'zod'
import { isPluginRepositoryPath } from '../plugins/installation/plugin-path-safety'

export function storyboardAudioFormat(file: string): 'wav' | 'mp3' | undefined {
  if (!file.startsWith('assets/audio/') || !isPluginRepositoryPath(file)) {
    return undefined
  }
  const name = file.slice(file.lastIndexOf('/') + 1)
  if (name.length <= 4) {
    return undefined
  }
  const extension = name.slice(-4).toLowerCase()
  return extension === '.wav' ? 'wav' : extension === '.mp3' ? 'mp3' : undefined
}

export const StoryboardAudioMixSchema = z.strictObject({
  musicFile: z
    .string()
    .trim()
    .max(512)
    .refine((file) => storyboardAudioFormat(file) !== undefined)
    .optional(),
  narrationVolume: z.number().min(0).max(1).default(1),
  musicVolume: z.number().min(0).max(1).default(0.2),
  duckDuringNarration: z.boolean().default(true)
})
export type StoryboardAudioMix = z.infer<typeof StoryboardAudioMixSchema>

export const DEFAULT_STORYBOARD_AUDIO_MIX = StoryboardAudioMixSchema.parse({})
