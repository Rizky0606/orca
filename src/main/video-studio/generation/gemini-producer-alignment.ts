import * as z from 'zod'
import type { NarrationCue } from './producer-narration-cues'

const invalid = 'video_studio_gemini_alignment_failed'
const WhisperWords = z.object({
  transcription: z
    .array(
      z.object({
        text: z.string().max(512),
        offsets: z.object({ from: z.int().nonnegative(), to: z.int().nonnegative() })
      })
    )
    .max(512)
})

function spelling(word: string): string {
  return word
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, '')
}

function oneSpellingEdit(a: string, b: string): boolean {
  if (a.length > b.length) {
    return oneSpellingEdit(b, a)
  }
  if (a.length < 5 || b.length - a.length > 1 || /\p{N}/u.test(`${a}${b}`)) {
    return false
  }
  let i = 0
  while (i < a.length && a[i] === b[i]) {
    i++
  }
  return a.length === b.length ? a.slice(i + 1) === b.slice(i + 1) : a.slice(i) === b.slice(i + 1)
}

export function alignGeminiNarration(
  script: string,
  raw: unknown,
  duration: number
): NarrationCue[] {
  const parsed = WhisperWords.safeParse(raw)
  if (!parsed.success) {
    throw new Error(invalid)
  }
  const scriptWords = script
    .trim()
    .split(/\s+/u)
    .map((text) => ({ text, key: spelling(text) }))
  const spoken = parsed.data.transcription
    .map(({ text, offsets }) => ({
      key: spelling(text),
      start: offsets.from / 1000,
      end: offsets.to / 1000
    }))
    .filter(({ key }) => key)
  const cues: NarrationCue[] = []
  let words: Omit<NarrationCue, 'words'>[] = []
  let end = 0
  let differences = 0
  let j = 0
  let length = 0
  const flush = () => {
    if (!words.length) {
      return
    }
    cues.push({
      start: words[0].start,
      end: words.at(-1)!.end,
      text: words.map(({ text }) => text).join(' '),
      words
    })
    words = []
    length = 0
  }
  for (const { text, key } of scriptWords) {
    const anchor = spoken[j]
    if (!anchor || !key) {
      throw new Error(invalid)
    }
    let last = anchor
    if (key !== anchor.key) {
      const next = spoken[j + 1]
      if (next && key === anchor.key + next.key) {
        last = next
        j++
      } else if (oneSpellingEdit(key, anchor.key)) {
        differences++
      } else {
        throw new Error(invalid)
      }
    }
    const start = Math.max(end, anchor.start)
    end = Math.min(duration, last.end)
    if (start >= end || last.end > duration + 0.12) {
      throw new Error(invalid)
    }
    const previous = words.at(-1)
    if (
      previous &&
      (words.length >= 6 ||
        length + text.length > 46 ||
        start - previous.end > 0.42 ||
        /[.!?]$/u.test(previous.text))
    ) {
      flush()
    }
    words.push({ text, start, end })
    length += text.length + 1
    j++
  }
  if (j !== spoken.length || differences > Math.max(1, Math.floor(scriptWords.length * 0.12))) {
    throw new Error(invalid)
  }
  flush()
  return cues
}
