import type { StoryBeatType } from '../../../shared/video-studio/video-studio-generation-contract'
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
import { generatedVideoAssetPath, type GeneratedSceneMotion } from './motion3d-assets'
import { renderEditorialDataCards, renderEditorialSceneHeader } from './motion3d-editorial-overlay'
import type { OverlayStyle } from './motion3d-editorial-spec'
import type { Motion3dOpenMotionPreset } from './motion3d-openmotion-preset'
import { renderCaptions, stageStyle } from './motion3d-overlay'
import { buildGeneratedMotion3dStage } from './motion3d-stage'
import type { ShotTransition } from './motion3d-stage-spec'
import { motionSpeedForBeat, type Motion3dVisualDefaults } from './motion3d-visual-style'
import type { NarrationCue } from './producer-narration-cues'

export type Motion3dShot = {
  heading: string
  narration: string
  transitionIn?: ShotTransition
  beat?: StoryBeatType
  motion?: GeneratedSceneMotion
  engineReason?: string
  durationSeconds: number
  audioSeconds: number
  captions?: readonly NarrationCue[]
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
      ...(shot.motion
        ? {
            assetFiles: [
              ...new Set(shot.motion.assets.map(({ assetId }) => generatedVideoAssetPath(assetId)))
            ]
          }
        : {}),
      ...(shot.engineReason ? { engineReason: shot.engineReason } : {}),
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
    producer: true,
    fps,
    ...videoStudioDimensionsForAspectRatio(project.aspectRatio),
    totalFrames,
    scenes
  })
}

export function buildMotion3dComposition(
  project: VideoStudioProject,
  shots: readonly Motion3dShot[],
  language: 'id' | 'en' = 'en',
  preset?: Motion3dOpenMotionPreset,
  visualDefaults?: Motion3dVisualDefaults,
  masterAudioFile?: string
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
  const rootOverlayStyle: OverlayStyle =
    visualDefaults?.overlayStyle ??
    shots.find(
      (shot) =>
        shot.motion?.overlayStyle === 'lab-hud' ||
        shot.motion?.overlayStyle === 'selam' ||
        shot.motion?.overlayStyle === 'editorial'
    )?.motion?.overlayStyle ??
    'default'
  const mounts: string[] = []
  const renderedVisuals: string[] = []
  const tracks: string[] = []
  const captions: string[] = []
  const generatedVisuals: Parameters<typeof buildGeneratedMotion3dStage>[0][number][] = []
  const fades: { start: number; end: number }[] = []
  const wipes: { start: number; end: number }[] = []
  const pushes: { start: number; end: number }[] = []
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
      (!shot.motion && !renderedVisualFile) ||
      !Number.isFinite(shot.audioSeconds) ||
      shot.audioSeconds <= 0 ||
      shot.durationSeconds <= 0 ||
      slot <= 0
    ) {
      throw new Error('video_studio_motion3d_shot_invalid')
    }
    const audioDuration = Math.min(slot, shot.audioSeconds)
    generatedVisuals.push({
      start,
      duration: slot,
      motion: shot.motion ?? null,
      beatMotionSpeed: motionSpeedForBeat(shot.beat)
    })
    if (shot.transitionIn === 'fade') {
      fades.push({ start, end: start + Math.min(0.28, slot / 4) })
    } else if (shot.transitionIn === 'wipe-object') {
      wipes.push({ start, end: start + Math.min(0.28, slot / 4) })
    } else if (shot.transitionIn === 'push') {
      pushes.push({ start, end: start + Math.min(0.26, slot / 4) })
    }
    if (renderedVisualFile) {
      renderedVisuals.push(
        `    <video id="visual-${id}" class="clip motion-rendered-visual" src="./${renderedVisualFile}" data-start="${start}" data-duration="${slot}" data-track-index="0" data-volume="0" muted playsinline></video>`
      )
    }
    mounts.push(
      `    <div id="mount-${id}" class="clip motion-scene" data-composition-id="${id}" data-composition-src="./${compositionFile}" data-no-timeline data-start="${start}" data-duration="${slot}" data-track-index="1" data-width="${width}" data-height="${height}"></div>`
    )
    const sceneOverlayStyle: OverlayStyle = shot.motion?.overlayStyle ?? rootOverlayStyle
    captions.push(
      renderCaptions(
        id,
        shot.captions ?? [{ start: 0, end: audioDuration, text: shot.narration }],
        startFrame,
        fps,
        shot.motion?.emphasisWords,
        sceneOverlayStyle === 'editorial' ||
          sceneOverlayStyle === 'selam' ||
          sceneOverlayStyle === 'lab-hud'
      )
    )
    if (!masterAudioFile) {
      tracks.push(
        `    <audio id="audio-${id}" src="./${narrationFile}" data-start="${start}" data-duration="${audioDuration}" data-track-index="2"></audio>`
      )
    }
    const headerHtml = renderEditorialSceneHeader({
      heading: shot.heading,
      eyebrow: shot.motion?.eyebrow,
      brandTag: shot.motion?.brandTag ?? visualDefaults?.brandTag,
      overlayStyle: sceneOverlayStyle,
      sceneIndex: index,
      totalScenes: shots.length
    })
    const cardsHtml = renderEditorialDataCards(shot.motion?.dataCards)
    return `<template id="tpl-${id}">
  <div id="content-${id}" class="motion-scene-content" data-composition-id="${id}" data-no-timeline data-width="${width}" data-height="${height}" data-duration="${slot}">
${headerHtml}
${cardsHtml}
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
  <main id="root" data-composition-id="${MAIN_COMPOSITION_ID}" data-start="0" data-duration="${duration}" data-width="${width}" data-height="${height}" data-fps="${fps}" data-layout="${layout}" data-overlay-style="${rootOverlayStyle}">
    <canvas id="motion-stage" width="${width}" height="${height}"></canvas>
${renderedVisuals.join('\n')}
${mounts.join('\n')}
${captions.join('\n')}
${
  masterAudioFile
    ? `    <audio id="audio-master" src="./${masterAudioFile}" data-start="0" data-duration="${duration}" data-track-index="2"></audio>`
    : tracks.join('\n')
}
${fades.length ? '    <div id="motion-fade" aria-hidden="true"></div>' : ''}
${wipes.length ? '    <div id="motion-wipe" aria-hidden="true"></div>' : ''}
  </main>
  <script>
    window.__hf = window.__hf || {};
    window.__hf.buildReady = window.__hf.buildReady || {};
    const clock = { seconds: 0 };
    let draw = () => {};
    window.__hf.buildReady.motion3d = import('./stage.js').then(async (stage) => {
      await stage.ready;
      draw = stage.renderAt;
      drawFrame();
    });
    const timeline = gsap.timeline({ paused: true });
    const words = Array.from(document.querySelectorAll('[data-word-from]'), (element) => ({
      element, from: Number(element.dataset.wordFrom), to: Number(element.dataset.wordTo)
    }));
    let activeWord;
    function drawFrame() {
      const frame = Math.round(clock.seconds * ${fps});
      let lo = 0, hi = words.length;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (words[mid].from <= frame) lo = mid + 1;
        else hi = mid;
      }
      const candidate = words[lo - 1];
      const word = candidate && frame < candidate.to ? candidate.element : undefined;
      if (activeWord !== word) {
        activeWord?.classList.remove('is-spoken');
        word?.classList.add('is-spoken');
        activeWord = word;
      }
      draw(frame / ${fps});
    }
    timeline.to(clock, { seconds: ${duration}, duration: ${duration}, ease: 'none', onUpdate: drawFrame }, 0);
    for (const { start, end } of ${JSON.stringify(fades)}) {
      timeline.fromTo('#motion-fade', { opacity: 0.88 },
        { opacity: 0, duration: end - start, ease: 'power1.out', immediateRender: false }, start);
    }
    for (const { start, end } of ${JSON.stringify(wipes)}) {
      timeline.fromTo('#motion-wipe', { scaleX: 1 },
        { scaleX: 0, duration: end - start, ease: 'power2.out', immediateRender: false }, start);
    }
    for (const { start, end } of ${JSON.stringify(pushes)}) {
      timeline.fromTo('#motion-stage', { xPercent: 12 },
        { xPercent: 0, duration: end - start, ease: 'power2.out', immediateRender: false }, start);
    }
    window.__timelines = window.__timelines || {};
    window.__timelines['${MAIN_COMPOSITION_ID}'] = timeline;
  </script>
</body>
</html>
`

  const stageJs = buildGeneratedMotion3dStage(generatedVisuals, preset, fps, visualDefaults)
  return { indexHtml, stageJs, scenes, productionPlan }
}
