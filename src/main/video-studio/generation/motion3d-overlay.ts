import { escapeHtml } from '../video-studio-document-seeds'
import type { NarrationCue } from './producer-narration-cues'
function splitCaption(text: string): string[] {
  const lines: string[] = []
  let line = ''
  for (const word of text.trim().split(/\s+/u)) {
    if (
      line &&
      (line.length + 1 + word.length > 82 || (line.length >= 24 && /[,;:.?!]$/u.test(line)))
    ) {
      lines.push(line)
      line = ''
    }
    line = line ? `${line} ${word}` : word
  }
  if (line) {
    lines.push(line)
  }
  return lines
}

export function renderCaptions(
  id: string,
  cues: readonly NarrationCue[],
  startFrame: number,
  fps: number
): string {
  let index = 0
  const offset = startFrame / fps
  const clip = (body: string, start: number, end: number) =>
    `    <p id="${id}-caption-${++index}" class="clip motion-caption" data-start="${offset + start}" data-duration="${end - start}" data-track-index="3" data-track-kind="captions">${body}</p>`
  return cues
    .flatMap(({ text, start, end, words }) => {
      if (words?.length) {
        return clip(
          words
            .map((word) => {
              const from = startFrame + Math.round(word.start * fps)
              const to = startFrame + Math.round(word.end * fps)
              return `<span data-word-from="${from}" data-word-to="${to}">${escapeHtml(word.text)}</span>`
            })
            .join(' '),
          start,
          end
        )
      }
      const lines = splitCaption(text)
      const total = lines.reduce((sum, line) => sum + line.length, 0)
      let consumed = 0
      return lines.map((line) => {
        const inPoint = start + ((end - start) * consumed) / total
        consumed += line.length
        return clip(escapeHtml(line), inPoint, start + ((end - start) * consumed) / total)
      })
    })
    .join('\n')
}

export const stageStyle = `
    * { box-sizing: border-box; }
    html, body { margin: 0; width: 100%; height: 100%; overflow: hidden; background: #242b30; }
    #root {
      position: relative; width: 100%; height: 100%; overflow: hidden;
      font-family: system-ui, sans-serif; color: #fff7ec;
    }
    #motion-stage { position: absolute; inset: 0; width: 100%; height: 100%; display: block; }
    .motion-rendered-visual { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: fill; }
    #motion-fade { position: absolute; inset: 0; pointer-events: none; background: #101c34; opacity: 0; }
    .motion-scene, .motion-scene-content { position: absolute; inset: 0; }
    .motion-heading { position: absolute; inset-inline: 8%; top: 10%; pointer-events: none; }
    .motion-heading h1 {
      width: max-content; max-width: 100%; margin: 0; padding: 0.14em 0.24em;
      border-radius: 0.14em; background: #172127; color: #fff9ee;
      font-size: 5.7vmin; font-weight: 780; letter-spacing: -0.04em;
      line-height: 1.08; overflow-wrap: anywhere; text-wrap: balance;
    }
    .motion-caption {
      position: absolute; inset-inline: 10%; bottom: 8%; width: max-content; max-width: 80%;
      margin: 0 auto; padding: 0.36em 0.65em; border: 1px solid #4a6d7d; border-radius: 0.5em;
      background: #111f33; color: #fff9ee; font-size: 3.35vmin; line-height: 1.28;
      text-align: center; text-wrap: balance; overflow-wrap: anywhere;
    }
    .motion-caption span { border-radius: 0.15em; }
    .motion-caption .is-spoken { background: #2353c4; color: #fff; }
    [data-layout="portrait"] .motion-heading { inset-inline: 8% 20%; top: 13%; }
    [data-layout="portrait"] .motion-caption { bottom: 21%; }
`
