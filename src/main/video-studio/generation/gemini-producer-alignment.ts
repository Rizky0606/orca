import { readFile, rm, stat } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'
import * as z from 'zod'
import type { VideoEngineProcessDeps } from '../engines/video-render-engine'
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

function oneCharSubstitution(a: string, b: string): boolean {
  if (a.length < 2 || a.length !== b.length || /\p{N}/u.test(`${a}${b}`)) {
    return false
  }
  let diff = 0
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) {
      diff += 1
      if (diff > 1) {
        return false
      }
    }
  }
  return diff === 1
}

function oneSpellingEdit(a: string, b: string): boolean {
  if (a.length > b.length) {
    return oneSpellingEdit(b, a)
  }
  if (a.length < 4 || b.length - a.length > 1 || /\p{N}/u.test(`${a}${b}`)) {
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
  for (let i = 0; i < scriptWords.length; i += 1) {
    const { text, key } = scriptWords[i]!
    const anchor = spoken[j]
    if (!anchor || !key) {
      throw new Error(invalid)
    }
    let last = anchor
    let mergedSecond: { text: string; key: string } | undefined
    if (key !== anchor.key) {
      const next = spoken[j + 1]
      const nextScript = scriptWords[i + 1]
      if (next && key === anchor.key + next.key) {
        last = next
        j++
      } else if (next && oneSpellingEdit(key, anchor.key + next.key)) {
        last = next
        j++
        differences++
      } else if (
        nextScript &&
        nextScript.key &&
        (anchor.key === key + nextScript.key || oneSpellingEdit(anchor.key, key + nextScript.key))
      ) {
        if (anchor.key !== key + nextScript.key) {
          differences++
        }
        mergedSecond = nextScript
        i++
      } else if (
        oneSpellingEdit(key, anchor.key) ||
        (next && nextScript && next.key === nextScript.key && oneCharSubstitution(key, anchor.key))
      ) {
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
    const entries = mergedSecond
      ? (() => {
          const w1 = Math.max(1, key.length)
          const w2 = Math.max(1, mergedSecond.key.length)
          const mid = start + ((end - start) * w1) / (w1 + w2)
          return [
            { text, start, end: mid },
            { text: mergedSecond.text, start: mid, end }
          ]
        })()
      : [{ text, start, end }]
    for (const entry of entries) {
      const previous = words.at(-1)
      if (
        previous &&
        (words.length >= 6 ||
          length + entry.text.length > 46 ||
          entry.start - previous.end > 0.42 ||
          /[.!?]$/u.test(previous.text))
      ) {
        flush()
      }
      words.push(entry)
      length += entry.text.length + 1
    }
    j++
  }
  if (j !== spoken.length || differences > Math.max(1, Math.floor(scriptWords.length * 0.12))) {
    throw new Error(invalid)
  }
  flush()
  return cues
}

export async function tryAlignAudioWithWhisper(params: {
  text: string
  language: 'id' | 'en'
  audioPath: string
  audioExtension: 'wav' | 'mp3'
  duration: number
  directory: string
  ffmpeg: string
  deps: VideoEngineProcessDeps
  whisperModelPath?: string
  signal: AbortSignal
}): Promise<NarrationCue[] | null> {
  const model =
    process.env.ORCA_VIDEO_STUDIO_WHISPER_MODEL?.trim() || params.whisperModelPath?.trim()
  if (!model || !isAbsolute(model)) {
    return null
  }
  const whisper = await params.deps.resolveCommand('whisper-cli')
  if (!whisper || !(await stat(model).catch(() => null))?.isFile()) {
    return null
  }
  const prefix = join(params.directory, 'whisper-align-local')
  const wav = `${prefix}.wav`
  try {
    const conv = await params.deps.runProcess({
      program: params.ffmpeg,
      args: [
        '-v',
        'error',
        '-nostdin',
        '-protocol_whitelist',
        'file',
        '-f',
        params.audioExtension,
        '-i',
        params.audioPath,
        '-t',
        String(params.duration),
        '-ac',
        '1',
        '-ar',
        '16000',
        '-c:a',
        'pcm_s16le',
        '-y',
        wav
      ],
      timeoutMs: 10_000,
      cwd: params.directory,
      signal: params.signal
    })
    if (conv.code !== 0) {
      return null
    }
    const rec = await params.deps.runProcess({
      program: whisper,
      args: [
        '-m',
        model,
        '-l',
        params.language,
        '-t',
        '4',
        '-sow',
        '-ml',
        '1',
        '-oj',
        '-of',
        prefix,
        wav
      ],
      timeoutMs: 60_000,
      cwd: params.directory,
      signal: params.signal
    })
    if (rec.code !== 0) {
      return null
    }
    return alignGeminiNarration(
      params.text,
      JSON.parse(await readFile(`${prefix}.json`, 'utf8')),
      params.duration
    )
  } catch {
    return null
  } finally {
    await Promise.all([rm(wav, { force: true }), rm(`${prefix}.json`, { force: true })])
  }
}
