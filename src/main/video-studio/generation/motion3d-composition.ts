import {
  VideoStudioProductionPlanSchema,
  type VideoStudioProductionPlan
} from '../../../shared/video-studio/video-studio-production-plan'
import {
  videoStudioDimensionsForAspectRatio,
  type VideoStudioEngine,
  type VideoStudioProject
} from '../../../shared/video-studio/video-studio-project'
import { escapeHtml } from '../video-studio-document-seeds'
import { MAIN_COMPOSITION_ID } from '../video-studio-html-templates'
import type { Motion3dOpenMotionPreset } from './motion3d-openmotion-preset'
import { MOTION_3D_VISUALS, type Motion3dPlan } from './motion3d-plan'
import { buildMotion3dStage, type Motion3dTimedVisual } from './motion3d-stage'

export type Motion3dShot = Motion3dPlan['shots'][number] & {
  durationSeconds: number
  audioSeconds: number
  audioExtension?: 'wav' | 'mp3'
  engine?: VideoStudioEngine
}

function createProductionPlan(
  project: VideoStudioProject,
  shots: readonly Motion3dShot[],
  preset?: Motion3dOpenMotionPreset
): VideoStudioProductionPlan {
  const { fps, durationSeconds } = project
  const totalFrames = durationSeconds * fps
  let startFrame = 0
  const scenes = shots.map((shot, index) => {
    const sceneId = `scene-${index + 1}`
    const durationFrames =
      index === shots.length - 1 ? totalFrames - startFrame : Math.round(shot.durationSeconds * fps)
    const scene = {
      sceneId,
      engine: shot.engine ?? 'hyperframes',
      startFrame,
      durationFrames,
      compositionFile: `compositions/${sceneId}.html`,
      ...(shot.engine === 'remotion'
        ? { renderedVisualFile: `assets/video/${sceneId}.mp4` }
        : preset
          ? { openMotionPresetFile: preset.path }
          : {}),
      narrationFile: `assets/audio/${sceneId}.${shot.audioExtension === 'mp3' ? 'mp3' : 'wav'}`
    }
    startFrame += durationFrames
    return scene
  })
  return VideoStudioProductionPlanSchema.parse({
    schemaVersion: 1,
    fps,
    ...videoStudioDimensionsForAspectRatio(project.aspectRatio),
    totalFrames,
    scenes
  })
}

function splitCaption(text: string): string[] {
  const lines: string[] = []
  let line = ''
  for (const word of text.trim().split(/\s+/u)) {
    if (
      line &&
      (line.length + 1 + word.length > 82 || (line.length >= 36 && /[.?!]$/u.test(line)))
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

function renderCaptions(id: string, narration: string, audioDuration: number): string {
  const lines = splitCaption(narration)
  const totalLength = lines.reduce((sum, line) => sum + line.length, 0)
  let consumed = 0
  return lines
    .map((line, index) => {
      const start = (audioDuration * consumed) / totalLength
      consumed += line.length
      const end = (audioDuration * consumed) / totalLength
      return `    <p id="${id}-caption-${index + 1}" class="clip motion-caption" data-start="${start}" data-duration="${end - start}" data-track-index="1" data-track-kind="captions">${escapeHtml(line)}</p>`
    })
    .join('\n')
}

const stageStyle = `
    * { box-sizing: border-box; }
    html, body { margin: 0; width: 100%; height: 100%; overflow: hidden; background: #101c34; }
    #root {
      position: relative; width: 100%; height: 100%; overflow: hidden;
      font-family: system-ui, sans-serif; color: #fff7ec;
      background: radial-gradient(ellipse at 51% 45%, #214c57 2%, #152c43 58%, #101c34 100%);
    }
    #root::before {
      position: absolute; content: ""; inset: 0; opacity: 0.22; pointer-events: none;
      background: repeating-linear-gradient(118deg, transparent 0 119px, #44647b 120px, transparent 122px 238px);
      mask-image: linear-gradient(180deg, transparent 7%, #000 42%, #000 74%, transparent 96%);
    }
    #motion-stage { position: absolute; left: 9%; top: 28%; width: 82%; height: 52%; display: block; }
    .motion-rendered-visual { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: fill; }
    #motion-fade { position: absolute; inset: 0; pointer-events: none; background: #101c34; opacity: 0; }
    .motion-scene, .motion-scene-content { position: absolute; inset: 0; }
    .motion-heading { position: absolute; inset-inline: 10%; top: 10%; }
    .motion-heading::before {
      display: block; content: ""; width: 1.2em; height: 5px; margin-bottom: 0.28em;
      background: #80f3c3; border-radius: 999px;
    }
    .motion-heading h1 {
      margin: 0; font-size: 6.3vmin; font-weight: 780; letter-spacing: -0.055em;
      line-height: 1.05; overflow-wrap: anywhere; text-wrap: balance;
    }
    .motion-caption {
      position: absolute; inset-inline: 10%; bottom: 8%; width: max-content; max-width: 80%;
      margin: 0 auto; padding: 0.36em 0.65em; border: 1px solid #4a6d7d; border-radius: 0.5em;
      background: #111f33; color: #fff9ee; font-size: 3.35vmin; line-height: 1.28;
      text-align: center; text-wrap: balance; overflow-wrap: anywhere;
    }
    [data-layout="portrait"] #motion-stage { left: 6%; top: 27%; width: 82%; height: 34%; }
    [data-layout="portrait"] .motion-heading { inset-inline: 12% 20%; top: 17%; }
    [data-layout="portrait"] .motion-caption {
      inset-inline: 11% auto; bottom: 36%; max-width: 60%; margin: 0; text-align: left;
    }
    [data-layout="landscape"] #motion-stage { left: 43%; top: 13%; width: 54%; height: 75%; }
    [data-layout="landscape"] .motion-heading { inset-inline: 8% 59%; top: 23%; }
    [data-layout="landscape"] .motion-caption {
      inset-inline: 8% auto; bottom: 23%; max-width: 32%; margin: 0; text-align: left;
    }
`

export function buildMotion3dComposition(
  project: VideoStudioProject,
  shots: readonly Motion3dShot[],
  language: 'id' | 'en' = 'en',
  preset?: Motion3dOpenMotionPreset
): {
  indexHtml: string
  stageJs: string
  scenes: string[]
  productionPlan: VideoStudioProductionPlan
} {
  const { durationSeconds: duration, fps } = project
  const total = shots.reduce((sum, shot) => sum + shot.durationSeconds, 0)
  if (
    !shots.length ||
    !Number.isFinite(total) ||
    !Number.isInteger(duration) ||
    duration < 1 ||
    !Number.isInteger(fps) ||
    fps < 1 ||
    total - duration > 0.000001
  ) {
    throw new Error('video_studio_motion3d_timing_invalid')
  }

  const productionPlan = createProductionPlan(project, shots, preset)
  const { width, height } = productionPlan
  const layout = width > height ? 'landscape' : width < height ? 'portrait' : 'square'
  const canvasWidth = Math.round(width * (layout === 'landscape' ? 0.54 : 0.82))
  const canvasHeight = Math.round(
    height * (layout === 'landscape' ? 0.75 : layout === 'portrait' ? 0.34 : 0.52)
  )
  const mounts: string[] = []
  const renderedVisuals: string[] = []
  const tracks: string[] = []
  const timedVisuals: Motion3dTimedVisual[] = []
  const fades: { start: number; end: number }[] = []
  const scenes = shots.map((shot, index) => {
    const {
      sceneId: id,
      startFrame,
      durationFrames,
      compositionFile,
      renderedVisualFile,
      narrationFile
    } = productionPlan.scenes[index]
    const start = startFrame / fps
    const slot = durationFrames / fps
    if (
      !MOTION_3D_VISUALS.includes(shot.visual) ||
      !Number.isFinite(shot.audioSeconds) ||
      shot.audioSeconds <= 0 ||
      shot.durationSeconds <= 0 ||
      slot <= 0
    ) {
      throw new Error('video_studio_motion3d_shot_invalid')
    }
    const audioDuration = Math.min(slot, shot.audioSeconds)
    timedVisuals.push({
      visual: renderedVisualFile ? null : shot.visual,
      start,
      duration: slot,
      cameraMove: shot.cameraMove
    })
    if (shot.transitionIn === 'fade') {
      fades.push({ start, end: start + Math.min(0.28, slot / 4) })
    }
    if (renderedVisualFile) {
      renderedVisuals.push(
        `    <video id="visual-${id}" class="clip motion-rendered-visual" src="./${renderedVisualFile}" data-start="${start}" data-duration="${slot}" data-track-index="0" data-volume="0" muted playsinline></video>`
      )
    }
    mounts.push(
      `    <div id="mount-${id}" class="clip motion-scene" data-composition-id="${id}" data-composition-src="./${compositionFile}" data-no-timeline data-start="${start}" data-duration="${slot}" data-track-index="1" data-width="${width}" data-height="${height}"></div>`
    )
    tracks.push(
      `    <audio id="audio-${id}" src="./${narrationFile}" data-start="${start}" data-duration="${audioDuration}" data-track-index="2"></audio>`
    )
    return `<template id="tpl-${id}">
  <div id="content-${id}" class="motion-scene-content" data-composition-id="${id}" data-no-timeline data-width="${width}" data-height="${height}" data-duration="${slot}">
    <div class="motion-heading"><h1>${escapeHtml(shot.heading)}</h1></div>
${renderCaptions(id, shot.narration, audioDuration)}
  </div>
</template>
`
  })

  const indexHtml = `<!doctype html>
<html lang="${language === 'id' ? 'id' : 'en'}">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=${width}, height=${height}" />
  <title>${escapeHtml(project.title)}</title>
  <script src="./assets/vendor/gsap.min.js"></script>
  <style>${stageStyle}  </style>
</head>
<body>
  <main id="root" data-composition-id="${MAIN_COMPOSITION_ID}" data-start="0" data-duration="${duration}" data-width="${width}" data-height="${height}" data-fps="${fps}" data-layout="${layout}">
    <canvas id="motion-stage" width="${canvasWidth}" height="${canvasHeight}"></canvas>
${renderedVisuals.join('\n')}
${mounts.join('\n')}
${tracks.join('\n')}
${fades.length ? '    <div id="motion-fade" aria-hidden="true"></div>' : ''}
  </main>
  <script>
    window.__hf = window.__hf || {};
    window.__hf.buildReady = window.__hf.buildReady || {};
    const clock = { seconds: 0 };
    let draw = () => {};
    window.__hf.buildReady.motion3d = import('./stage.js').then((stage) => {
      draw = stage.renderAt;
      draw(clock.seconds);
    });
    const timeline = gsap.timeline({ paused: true });
    timeline.to(clock, { seconds: ${duration}, duration: ${duration}, ease: 'none', onUpdate: () => draw(clock.seconds) }, 0);
    for (const { start, end } of ${JSON.stringify(fades)}) {
      timeline.fromTo('#motion-fade', { opacity: 0.88 },
        { opacity: 0, duration: end - start, ease: 'power1.out', immediateRender: false }, start);
    }
    window.__timelines = window.__timelines || {};
    window.__timelines['${MAIN_COMPOSITION_ID}'] = timeline;
  </script>
</body>
</html>
`

  return { indexHtml, stageJs: buildMotion3dStage(timedVisuals, preset), scenes, productionPlan }
}
