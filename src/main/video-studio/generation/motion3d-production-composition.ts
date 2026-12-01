import { writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { VIDEO_STUDIO_PRODUCTION_PLAN_FILE } from '../../../shared/video-studio/video-studio-production-plan'
import type { VideoStudioProject } from '../../../shared/video-studio/video-studio-project'
import { formatStoryboardMarkdown } from '../documents/video-studio-markdown-sync'
import { probeRemotionSceneRuntime, renderRemotionScene } from '../engines/remotion-scene-runtime'
import type { VideoEngineProcessDeps } from '../engines/video-render-engine'
import { buildMotion3dComposition, type Motion3dShot } from './motion3d-composition'
import type { Motion3dOpenMotionPreset } from './motion3d-openmotion-preset'

export async function writeMotion3dProductionComposition(params: {
  project: VideoStudioProject
  shots: Motion3dShot[]
  language: 'id' | 'en'
  idea: string
  preset?: Motion3dOpenMotionPreset
  staged: string
  deps: VideoEngineProcessDeps
  signal: AbortSignal
}) {
  const { project, shots, language, staged, deps, signal } = params
  const useRemotion =
    shots.some(({ visual }) => visual === 'bars') &&
    (await probeRemotionSceneRuntime(deps)).available
  const routed = useRemotion
    ? shots.map((shot) =>
        shot.visual === 'bars' ? { ...shot, engine: 'remotion' as const } : shot
      )
    : shots
  signal.throwIfAborted()
  const source = buildMotion3dComposition(project, routed, language, params.preset)
  const { width, height, fps, scenes } = source.productionPlan

  for (const [index, { renderedVisualFile, durationFrames }] of scenes.entries()) {
    if (renderedVisualFile) {
      await renderRemotionScene({
        outputDir: join(staged, dirname(renderedVisualFile)),
        fileName: basename(renderedVisualFile),
        width,
        height,
        fps,
        durationFrames,
        cameraMove: shots[index].cameraMove,
        deps,
        signal
      })
    }
  }
  await Promise.all([
    writeFile(join(staged, 'index.html'), source.indexHtml),
    writeFile(join(staged, 'stage.js'), source.stageJs),
    writeFile(
      join(staged, VIDEO_STUDIO_PRODUCTION_PLAN_FILE),
      `${JSON.stringify(source.productionPlan, null, 2)}\n`
    ),
    writeFile(
      join(staged, 'SCRIPT.md'),
      `${shots.map(({ narration }) => narration).join('\n\n')}\n`
    ),
    writeFile(
      join(staged, 'STORYBOARD.md'),
      formatStoryboardMarkdown({
        frontmatter: {
          message: params.idea,
          duration: project.durationSeconds,
          format: `${width}x${height}`
        },
        frames: shots.map((shot, i) => ({
          sceneId: scenes[i].sceneId,
          frameNumber: i + 1,
          title: shot.heading,
          duration: scenes[i].durationFrames / fps,
          status: 'animated',
          engine: scenes[i].engine,
          camera: shot.cameraMove,
          transitionIn: shot.transitionIn,
          src: scenes[i].compositionFile,
          voiceover: shot.narration,
          voiceoverFile: scenes[i].narrationFile,
          assets: [],
          motionPresets: [],
          lockedSections: [],
          extra: {
            visual: shot.visual,
            ...(scenes[i].openMotionPresetFile
              ? { openmotion_preset: scenes[i].openMotionPresetFile }
              : {})
          }
        })),
        lockedSections: []
      })
    ),
    ...source.scenes.map((html, i) => writeFile(join(staged, scenes[i].compositionFile), html))
  ])
  return [
    'index.html',
    'SCRIPT.md',
    'STORYBOARD.md',
    'stage.js',
    VIDEO_STUDIO_PRODUCTION_PLAN_FILE,
    ...scenes.flatMap(({ compositionFile, narrationFile, renderedVisualFile }) =>
      [compositionFile, narrationFile, renderedVisualFile].filter(
        (path): path is string => path !== undefined
      )
    )
  ]
}
