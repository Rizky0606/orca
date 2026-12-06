export type NarrationWord = { start: number; end: number; text: string }
export type NarrationCue = NarrationWord & { words?: NarrationWord[] }

export function expandCueToWordTimings(cue: NarrationCue): NarrationWord[] {
  if (cue.words?.length) {
    return cue.words
  }
  const tokens = cue.text.trim().split(/\s+/u).filter(Boolean)
  if (!tokens.length || cue.end <= cue.start) {
    return []
  }
  const weights = tokens.map((word) => Math.max(1, word.replace(/[^\p{L}\p{N}]/gu, '').length))
  const totalWeight = weights.reduce((sum, w) => sum + w, 0)
  const span = cue.end - cue.start
  let cursor = cue.start
  return tokens.map((text, index) => {
    const slice = (span * weights[index]!) / totalWeight
    const start = cursor
    const end = index === tokens.length - 1 ? cue.end : Math.min(cue.end, cursor + slice)
    cursor = end
    return { text, start, end }
  })
}

export function parseProducerNarrationCues(srt: string, duration: number): NarrationCue[] {
  const timestamp = '(\\d{2}):(\\d{2}):(\\d{2})[,\\.](\\d{3})'
  const timing = new RegExp(`^${timestamp} --> ${timestamp}$`, 'm')
  const cues: NarrationCue[] = []
  for (const block of srt.trim().split(/\r?\n\s*\r?\n/u)) {
    const match = timing.exec(block)
    if (!match) {
      throw new Error('Invalid narration subtitle timestamp')
    }
    const [, h1, m1, s1, ms1, h2, m2, s2, ms2] = match.map(Number)
    const start = Math.max(cues.at(-1)?.end ?? 0, h1 * 3600 + m1 * 60 + s1 + ms1 / 1000)
    const end = Math.min(duration, h2 * 3600 + m2 * 60 + s2 + ms2 / 1000)
    const text = block
      .slice(match.index + match[0].length)
      .trim()
      .replace(/\s+/gu, ' ')
    if (end > start && text) {
      cues.push({ start, end, text })
    }
  }
  if (!cues.length) {
    throw new Error('Narration returned no timed subtitles')
  }
  return cues
}

/** Groups single-word SRT cues (e.g. Edge WordBoundary) into readable 4–6 word phrases while preserving exact word timings. */
export function groupWordCuesIntoPhrases(cues: readonly NarrationCue[]): NarrationCue[] {
  if (cues.length <= 1 || cues.some((cue) => cue.text.includes(' '))) {
    return [...cues]
  }
  const phrases: NarrationCue[] = []
  let bucket: NarrationWord[] = []
  const flush = () => {
    if (!bucket.length) {
      return
    }
    phrases.push({
      start: bucket[0]!.start,
      end: bucket.at(-1)!.end,
      text: bucket.map((w) => w.text).join(' '),
      words: bucket
    })
    bucket = []
  }
  for (const cue of cues) {
    bucket.push({ start: cue.start, end: cue.end, text: cue.text })
    const chars = bucket.reduce((sum, w) => sum + w.text.length + 1, 0)
    if (bucket.length >= 6 || chars >= 38 || /[.!?,;:]$/.test(cue.text)) {
      flush()
    }
  }
  flush()
  return phrases
}

/** Splits narration text into readable 4–6 word karaoke phrases when exact word alignment is unavailable. */
export function buildProportionalPhraseCues(text: string, duration: number): NarrationCue[] {
  const baseCue: NarrationCue = { start: 0, end: duration, text: text.trim() }
  const words = expandCueToWordTimings(baseCue)
  return words.length > 0 ? groupWordCuesIntoPhrases(words) : [baseCue]
}
