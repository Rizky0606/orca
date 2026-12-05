import { escapeHtml } from '../video-studio-document-seeds'
import { editorialOverlayStyle } from './motion3d-editorial-overlay'
import { expandCueToWordTimings, type NarrationCue } from './producer-narration-cues'

function normalizeWordKey(word: string): string {
  return word
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, '')
}

function splitWordGroups(
  words: ReturnType<typeof expandCueToWordTimings>,
  maxWords = 6,
  maxChars = 42
) {
  const groups: ReturnType<typeof expandCueToWordTimings>[] = []
  let current: ReturnType<typeof expandCueToWordTimings> = []
  let charCount = 0
  for (const word of words) {
    if (
      current.length > 0 &&
      (current.length >= maxWords ||
        charCount + 1 + word.text.length > maxChars ||
        (charCount >= Math.min(20, Math.floor(maxChars * 0.65)) &&
          /[,;:.?!]$/u.test(current.at(-1)!.text)))
    ) {
      groups.push(current)
      current = []
      charCount = 0
    }
    current.push(word)
    charCount += word.text.length + 1
  }
  if (current.length) {
    groups.push(current)
  }
  return groups
}

export function renderCaptions(
  id: string,
  cues: readonly NarrationCue[],
  startFrame: number,
  fps: number,
  emphasisWords?: readonly string[],
  compactEditorial = false
): string {
  let index = 0
  const offset = startFrame / fps
  const emphasisSet = new Set(
    (emphasisWords ?? []).map(normalizeWordKey).filter((entry) => entry.length > 0)
  )
  const clip = (body: string, start: number, end: number) =>
    `    <p id="${id}-caption-${++index}" class="clip motion-caption" data-start="${offset + start}" data-duration="${Math.max(0.05, end - start)}" data-track-index="3" data-track-kind="captions">${body}</p>`

  return cues
    .flatMap((cue) => {
      const words = expandCueToWordTimings(cue)
      if (!words.length) {
        return clip(escapeHtml(cue.text), cue.start, cue.end)
      }
      const groups = splitWordGroups(words, compactEditorial ? 4 : 6, compactEditorial ? 26 : 42)
      return groups.map((group) => {
        const body = group
          .map((word) => {
            const from = startFrame + Math.round(word.start * fps)
            const to = Math.max(from + 1, startFrame + Math.round(word.end * fps))
            const isEmphasis = emphasisSet.has(normalizeWordKey(word.text))
            const classAttr = isEmphasis ? ' class="is-emphasis"' : ''
            return `<span data-word-from="${from}" data-word-to="${to}"${classAttr}>${escapeHtml(word.text)}</span>`
          })
          .join(' ')
        return clip(body, group[0]!.start, group.at(-1)!.end)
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
    #motion-wipe { position: absolute; inset: 0; pointer-events: none; background: #101c34; transform-origin: right center; transform: scaleX(0); }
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
      background: rgba(17, 31, 51, 0.92); color: #fff9ee; font-size: 3.35vmin; line-height: 1.32;
      text-align: center; text-wrap: balance; overflow-wrap: anywhere;
      box-shadow: 0 6px 20px rgba(0, 0, 0, 0.35);
    }
    .motion-caption span { display: inline-block; padding: 0 0.1em; border-radius: 0.15em; }
    .motion-caption .is-emphasis { color: #fde047; font-weight: 800; font-size: 1.08em; }
    .motion-caption .is-spoken { background: #2353c4; color: #fff; }
    .motion-caption .is-emphasis.is-spoken { background: #eab308; color: #0f172a; }
    [data-layout="portrait"] .motion-heading { inset-inline: 8% 18%; top: 13%; }
    [data-layout="portrait"] .motion-caption { inset-inline: 10%; bottom: 22%; max-width: 80%; }
${editorialOverlayStyle}`
