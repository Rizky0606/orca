export type NarrationWord = { start: number; end: number; text: string }
export type NarrationCue = NarrationWord & { words?: NarrationWord[] }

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
