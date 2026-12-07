import { escapeHtml } from '../video-studio-document-seeds'
import type { DataCard, OverlayStyle } from './motion3d-editorial-spec'

const SELAM_FIN_SVG =
  '<svg class="motion-brand-fin" viewBox="0 0 20 20" width="16" height="16" aria-hidden="true"><path d="M3 15 C5 7 10 3 16 3 C13 7 13 11 16 15 Z" fill="#14b8a6"/></svg>'

export function renderEditorialSceneHeader(params: {
  heading: string
  eyebrow?: string
  brandTag?: string
  overlayStyle: OverlayStyle
  sceneIndex?: number
  totalScenes?: number
}): string {
  const { heading, eyebrow, brandTag, overlayStyle, sceneIndex = 0, totalScenes = 1 } = params
  if (overlayStyle === 'lab-hud') {
    const segs = Array.from({ length: Math.max(1, totalScenes) }, (_, i) => {
      const cls = i < sceneIndex ? 'is-done' : i === sceneIndex ? 'is-active' : ''
      return `<span class="lab-progress-seg ${cls}"></span>`
    }).join('')
    const num = String(sceneIndex + 1).padStart(2, '0')
    const cleanEyebrow = eyebrow?.replace(/^\s*\d{1,2}\s*[·•:/-]\s*/, '').trim()
    const kicker = cleanEyebrow
      ? `${num} · ${cleanEyebrow}`
      : `${num} / ${String(totalScenes).padStart(2, '0')}`
    return `    <div class="lab-progress-bar" data-layout-ignore aria-hidden="true">${segs}</div>
    <div class="motion-heading is-lab-hud">
      <div class="lab-chapter-kicker" data-layout-ignore>${escapeHtml(kicker)}</div>
      <h1>${escapeHtml(heading)}</h1>
      <div class="lab-title-rule" aria-hidden="true"></div>
    </div>`
  }
  const isCleanHeader = overlayStyle === 'editorial' || overlayStyle === 'selam'
  if (!isCleanHeader && !eyebrow && !brandTag) {
    return `    <div class="motion-heading"><h1>${escapeHtml(heading)}</h1></div>`
  }
  const brandIcon =
    overlayStyle === 'selam' ? SELAM_FIN_SVG : '<i class="motion-brand-dot" aria-hidden="true"></i>'
  const brandHtml = brandTag
    ? `<div class="motion-brand-pill${overlayStyle === 'selam' ? ' is-selam' : ''}" data-layout-ignore>${overlayStyle === 'selam' ? brandIcon : ''}<span>${escapeHtml(brandTag)}</span>${overlayStyle === 'selam' ? '' : brandIcon}</div>`
    : ''
  const eyebrowHtml = eyebrow
    ? `<div class="motion-eyebrow" data-layout-ignore>${escapeHtml(eyebrow)}</div>`
    : ''
  return `${brandHtml}
    <div class="motion-heading${isCleanHeader ? ' is-editorial' : ''}">${eyebrowHtml}<h1>${escapeHtml(heading)}</h1></div>`
}

export function renderEditorialDataCards(cards?: readonly DataCard[]): string {
  if (!cards?.length) {
    return ''
  }
  const items = cards
    .map((card) => {
      const start = card.startAt ?? 0
      const end = card.endAt ?? 1
      const hasCounter = card.animateFrom !== undefined && card.animateTo !== undefined
      const numberHtml = hasCounter
        ? `<span data-counter-from="${card.animateFrom}" data-counter-to="${card.animateTo}" data-counter-decimals="${card.animateDecimals ?? 0}" data-counter-start="${start}" data-counter-end="${end}">${escapeHtml(card.value)}</span>`
        : escapeHtml(card.value)
      const prefixHtml = card.prefix
        ? `<span class="card-prefix">${escapeHtml(card.prefix)}</span>`
        : ''
      const unitHtml = card.unit ? `<span class="card-unit">${escapeHtml(card.unit)}</span>` : ''
      const dotsHtml = card.dots
        ? `<div class="card-dots">${Array.from({ length: card.dots.count }, (_, i) => {
            const filled = i < (card.dots!.filled ?? card.dots!.count)
            const style =
              filled && card.dots!.color
                ? ` style="background:${escapeHtml(card.dots!.color)}"`
                : ''
            return `<span class="card-dot${filled ? ' is-filled' : ''}"${style}></span>`
          }).join('')}</div>`
        : ''
      const footerHtml =
        card.footerLeft || card.badge
          ? `<div class="card-footer"><span class="card-footer-left">${escapeHtml(card.footerLeft ?? '')}</span>${
              card.badge
                ? `<span class="card-badge tone-${card.badgeTone ?? 'yellow'}">${escapeHtml(card.badge)}</span>`
                : ''
            }</div>`
          : ''
      return `<article class="motion-data-card tone-${card.tone ?? 'neutral'}" data-card-start="${start}" data-card-end="${end}">
        <div class="card-eyebrow" data-layout-ignore>${escapeHtml(card.eyebrow)}</div>
        <div class="card-value">${prefixHtml}${numberHtml}${unitHtml}</div>
        ${dotsHtml}
        ${footerHtml}
      </article>`
    })
    .join('\n')
  const colsClass = cards.length === 1 ? ' cols-1' : ' cols-2'
  return `    <section class="motion-data-cards${colsClass}" aria-label="Metrics">\n${items}\n    </section>`
}

export const editorialOverlayStyle = `
    #motion-callout-layer {
      position: absolute; inset: 0; pointer-events: none; z-index: 6; overflow: hidden;
    }
    #motion-callout-svg { position: absolute; inset: 0; width: 100%; height: 100%; }
    #motion-callout-pills { position: absolute; inset: 0; }
    .motion-callout-pill {
      position: absolute; transform: translate(-50%, -50%);
      padding: 0.28em 0.72em; border-radius: 999px;
      background: #ffffff; color: #111827; font-size: 2.65vmin; font-weight: 700;
      letter-spacing: -0.01em; white-space: nowrap;
      box-shadow: 0 4px 14px rgba(15, 23, 42, 0.16); border: 1px solid rgba(15, 23, 42, 0.08);
    }
    .motion-callout-pill.tone-warm { background: #dc2626; color: #ffffff; border-color: transparent; }
    .motion-callout-pill.tone-cool { background: #0284c7; color: #ffffff; border-color: transparent; }
    .motion-callout-pill.tone-accent { background: #facc15; color: #111827; border-color: transparent; }
    .motion-callout-pill.tone-teal { background: #0d9488; color: #ffffff; border-color: transparent; }
    .motion-callout-pill.tone-coral { background: #ff6b4a; color: #ffffff; border-color: transparent; }
    .motion-callout-pill.tone-dark { background: #0b1922; color: #ffffff; border-color: transparent; }

    .motion-brand-pill {
      position: absolute; top: 8.5%; right: 6.5%; z-index: 8; pointer-events: none;
      display: inline-flex; align-items: center; gap: 0.45em;
      padding: 0.26em 0.65em 0.26em 0.78em; border-radius: 999px;
      background: #22262b; color: #f8fafc; font-size: 2.15vmin; font-weight: 750;
      letter-spacing: -0.01em; box-shadow: 0 4px 12px rgba(0, 0, 0, 0.16);
    }
    .motion-brand-pill.is-selam {
      background: #0b1922; color: #f0fdfa; padding: 0.28em 0.8em 0.28em 0.62em;
      border: 1px solid rgba(20, 184, 166, 0.35);
    }
    .motion-brand-fin { width: 1.05em; height: 1.05em; display: inline-block; flex-shrink: 0; }
    .motion-brand-dot {
      width: 0.85em; height: 0.85em; border-radius: 999px; background: #facc15; display: inline-block;
    }

    .motion-heading.is-editorial { inset-inline: 6.5% 24%; top: 9%; }
    .motion-heading.is-editorial .motion-eyebrow {
      margin: 0 0 0.45em; color: #525866; font-size: 2.05vmin; font-weight: 700;
      letter-spacing: 0.12em; text-transform: uppercase;
    }
    .motion-heading.is-editorial h1 {
      padding: 0; background: transparent; color: #111827; border-radius: 0;
      font-size: 6.4vmin; font-weight: 850; letter-spacing: -0.035em; line-height: 1.04;
    }

    .motion-data-cards {
      position: absolute; inset-inline: 6.5%; top: 23.5%; z-index: 7; pointer-events: none;
      display: grid; gap: 2.4vmin;
    }
    .motion-data-cards.cols-1 { grid-template-columns: minmax(0, 48%); }
    .motion-data-cards.cols-2 { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .motion-data-card {
      padding: 2.1vmin 2.4vmin; border-radius: 2.2vmin; background: rgba(255, 255, 255, 0.96);
      color: #111827; box-shadow: 0 10px 26px rgba(15, 23, 42, 0.1);
      border: 1px solid rgba(15, 23, 42, 0.06);
      transition: opacity 0.18s ease, transform 0.18s ease;
    }
    .motion-data-card .card-eyebrow {
      color: #64748b; font-size: 1.75vmin; font-weight: 700; letter-spacing: 0.1em;
      text-transform: uppercase; margin-bottom: 0.55em;
    }
    .motion-data-card .card-value {
      font-size: 4.5vmin; font-weight: 850; letter-spacing: -0.03em; line-height: 1.05;
      color: #111827; font-variant-numeric: tabular-nums;
    }
    .motion-data-card.tone-warm .card-value { color: #dc2626; }
    .motion-data-card.tone-cool .card-value { color: #0284c7; }
    .motion-data-card .card-unit { font-size: 0.52em; font-weight: 700; margin-left: 0.18em; color: #334155; }
    .motion-data-card .card-dots {
      display: flex; flex-wrap: wrap; gap: 0.55vmin; margin-top: 1.1vmin;
    }
    .motion-data-card .card-dot {
      width: 1.45vmin; height: 1.45vmin; border-radius: 999px; background: #cbd5e1;
    }
    .motion-data-card .card-dot.is-filled { background: #1e293b; }
    .motion-data-card.tone-warm .card-dot.is-filled { background: #dc2626; }
    .motion-data-card .card-footer {
      display: flex; align-items: center; justify-content: space-between; gap: 1vmin;
      margin-top: 1.3vmin; padding-top: 1vmin; border-top: 1.5px dashed #e2e8f0;
      font-size: 1.95vmin; font-weight: 650; color: #475569;
    }
    .motion-data-card .card-badge {
      padding: 0.22em 0.65em; border-radius: 999px; font-weight: 800; font-size: 0.92em; white-space: nowrap;
    }
    .card-badge.tone-yellow { background: #facc15; color: #111827; }
    .card-badge.tone-warm { background: #fee2e2; color: #b91c1c; }
    .card-badge.tone-cool { background: #e0f2fe; color: #0369a1; }
    .card-badge.tone-green { background: #dcfce7; color: #15803d; }
    .card-badge.tone-teal { background: #14b8a6; color: #ffffff; }
    .card-badge.tone-coral { background: #ff6b4a; color: #ffffff; }
    .card-badge.tone-dark { background: #0b1922; color: #ffffff; }

    [data-overlay-style="editorial"] .motion-caption,
    [data-overlay-style="selam"] .motion-caption {
      z-index: 9; border: none; border-radius: 1.4vmin; padding: 0.34em 0.72em;
      background: #0d1117; color: #ffffff; font-size: 3.45vmin; font-weight: 780;
      letter-spacing: -0.015em; box-shadow: 0 8px 24px rgba(0, 0, 0, 0.24);
    }
    [data-overlay-style="selam"] .motion-caption {
      background: #0b1922; border: 1px solid rgba(45, 212, 191, 0.22);
    }
    [data-overlay-style="editorial"] .motion-caption .is-emphasis,
    [data-overlay-style="selam"] .motion-caption .is-emphasis {
      color: #ffffff; font-weight: 820; font-size: 1em;
    }
    [data-overlay-style="editorial"] .motion-caption .is-spoken,
    [data-overlay-style="editorial"] .motion-caption .is-emphasis.is-spoken {
      background: transparent; color: #facc15;
    }
    [data-overlay-style="selam"] .motion-caption .is-spoken,
    [data-overlay-style="selam"] .motion-caption .is-emphasis.is-spoken {
      background: transparent; color: #2dd4bf;
    }
    [data-layout="portrait"][data-overlay-style="editorial"] .motion-caption,
    [data-layout="portrait"][data-overlay-style="selam"] .motion-caption {
      bottom: 18%; max-width: 84%;
    }

    /* Midnight Lab HUD — distinct darkroom cinema template */
    [data-overlay-style="lab-hud"]::after {
      content: ''; position: absolute; inset-inline: 0; bottom: 0; height: 34%;
      background: linear-gradient(to top, rgba(6, 10, 22, 0.92), rgba(6, 10, 22, 0.48) 58%, transparent);
      pointer-events: none; z-index: 4;
    }
    .lab-progress-bar {
      position: absolute; top: 5.5%; inset-inline: 8%; z-index: 8;
      display: flex; gap: 0.9vmin; pointer-events: none;
    }
    .lab-progress-seg {
      flex: 1; height: 0.45vmin; border-radius: 999px; background: rgba(248, 250, 252, 0.2);
    }
    .lab-progress-seg.is-done { background: rgba(255, 107, 74, 0.55); }
    .lab-progress-seg.is-active { background: #ff6b4a; box-shadow: 0 0 10px rgba(255, 107, 74, 0.7); }
    .motion-heading.is-lab-hud {
      inset-inline: 7%; top: 8.2%; text-align: center; display: flex; flex-direction: column; align-items: center;
    }
    .lab-chapter-kicker {
      display: inline-block; padding: 0.22em 0.75em; margin-bottom: 0.55em; border-radius: 0.5vmin;
      border: 1px solid rgba(255, 107, 74, 0.48); background: rgba(255, 107, 74, 0.14);
      color: #ff9a80; font-size: 1.95vmin; font-weight: 750; letter-spacing: 0.13em; text-transform: uppercase;
    }
    .motion-heading.is-lab-hud h1 {
      padding: 0; background: transparent; color: #f8fafc; font-size: 6vmin; font-weight: 850;
      letter-spacing: -0.03em; line-height: 1.06; text-shadow: 0 4px 18px rgba(0, 0, 0, 0.55);
    }
    .lab-title-rule {
      width: 9.5vmin; height: 0.48vmin; margin-top: 1.1vmin; border-radius: 999px; background: #ff6b4a;
    }
    [data-overlay-style="lab-hud"] .motion-data-cards {
      top: auto; bottom: 24.5%; inset-inline: 6.5%; gap: 1.8vmin; z-index: 7;
    }
    [data-overlay-style="lab-hud"] .motion-data-cards.cols-1 {
      grid-template-columns: minmax(0, 74%); justify-content: center;
    }
    [data-overlay-style="lab-hud"] .motion-data-card {
      padding: 1.6vmin 2.1vmin; border-radius: 1vmin; background: rgba(15, 23, 42, 0.84);
      color: #f8fafc; border: 1px solid rgba(148, 163, 184, 0.24); border-left: 0.55vmin solid #ff6b4a;
      box-shadow: 0 12px 30px rgba(0, 0, 0, 0.42); backdrop-filter: blur(10px);
    }
    [data-overlay-style="lab-hud"] .motion-data-card.tone-cool { border-left-color: #38bdf8; }
    [data-overlay-style="lab-hud"] .motion-data-card.tone-teal { border-left-color: #2dd4bf; }
    [data-overlay-style="lab-hud"] .motion-data-card .card-eyebrow { color: #94a3b8; }
    [data-overlay-style="lab-hud"] .motion-data-card .card-value { color: #f8fafc; font-size: 4vmin; }
    [data-overlay-style="lab-hud"] .motion-data-card.tone-warm .card-value { color: #ff7849; }
    [data-overlay-style="lab-hud"] .motion-data-card.tone-cool .card-value { color: #38bdf8; }
    [data-overlay-style="lab-hud"] .motion-data-card .card-unit { color: #cbd5e1; }
    [data-overlay-style="lab-hud"] .motion-data-card .card-dot { background: rgba(148, 163, 184, 0.3); }
    [data-overlay-style="lab-hud"] .motion-data-card .card-dot.is-filled { background: #ff6b4a; }
    [data-overlay-style="lab-hud"] .motion-data-card .card-footer {
      border-top-color: rgba(148, 163, 184, 0.2); color: #cbd5e1; margin-top: 0.9vmin; padding-top: 0.75vmin;
    }
    [data-overlay-style="lab-hud"] .motion-callout-pill {
      border-radius: 0.55vmin; background: rgba(11, 17, 32, 0.9); color: #f8fafc;
      border: 1px solid rgba(148, 163, 184, 0.32); border-left: 0.5vmin solid #38bdf8;
      box-shadow: 0 8px 20px rgba(0, 0, 0, 0.45);
    }
    [data-overlay-style="lab-hud"] .motion-callout-pill.tone-coral,
    [data-overlay-style="lab-hud"] .motion-callout-pill.tone-warm { border-left-color: #ff6b4a; background: rgba(11, 17, 32, 0.92); color: #fff1ed; }
    [data-overlay-style="lab-hud"] .motion-callout-pill.tone-teal { border-left-color: #2dd4bf; background: rgba(11, 17, 32, 0.92); color: #ccfbf1; }
    [data-overlay-style="lab-hud"] .motion-caption {
      z-index: 9; inset-inline: 7%; bottom: 11.5%; max-width: 86%; padding: 0;
      background: transparent; border: none; border-radius: 0; box-shadow: none;
      color: rgba(248, 250, 252, 0.95); font-size: 4.1vmin; font-weight: 850; line-height: 1.24;
      text-shadow: 0 3px 16px rgba(0, 0, 0, 0.92), 0 1px 3px rgba(0, 0, 0, 0.95);
    }
    [data-overlay-style="lab-hud"] .motion-caption .is-spoken,
    [data-overlay-style="lab-hud"] .motion-caption .is-emphasis.is-spoken {
      background: transparent; color: #ff7849; border-bottom: 0.38vmin solid #ff7849;
    }
`
