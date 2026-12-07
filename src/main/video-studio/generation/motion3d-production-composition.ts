import { mkdir, rm, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { VIDEO_STUDIO_PRODUCTION_PLAN_FILE } from '../../../shared/video-studio/video-studio-production-plan'
import type { VideoStudioProject } from '../../../shared/video-studio/video-studio-project'
import { formatStoryboardMarkdown } from '../documents/video-studio-markdown-sync'
import { renderRemotionScene } from '../engines/remotion-scene-runtime'
import type { VideoEngineProcessDeps } from '../engines/video-render-engine'
import { buildMotion3dAudioStems, type TimedSfxPlacement } from './motion3d-audio-mastering'
import type { AudioMood } from './motion3d-audio-library'
import { buildMotion3dComposition, type Motion3dShot } from './motion3d-composition'
import type { Motion3dOpenMotionPreset } from './motion3d-openmotion-preset'
import { shotHud } from './motion3d-production-plan'
import { generatedSceneCodePath } from './motion3d-scene-coder'
import type { Motion3dVisualDefaults } from './motion3d-visual-style'
import type { ProducerChart } from './video-producer-planning'
import type { VideoProducerReferenceAnalysis } from './video-producer-reference'

export async function writeMotion3dProductionComposition(params: {
  project: VideoStudioProject
  projectDir?: string
  shots: (Motion3dShot & { chart?: ProducerChart; action?: string; evidence?: number[] })[]
  codeAssetIds?: readonly string[]
  language: 'id' | 'en'
  idea: string
  preset?: Motion3dOpenMotionPreset
  visualDefaults?: Motion3dVisualDefaults
  staged: string
  deps: VideoEngineProcessDeps
  signal: AbortSignal
  referenceAnalysis?: readonly VideoProducerReferenceAnalysis[]
}) {
  const { project, projectDir, shots, codeAssetIds, language, staged, deps, signal } = params
  signal.throwIfAborted()
  const basePlan = buildMotion3dComposition(
    project,
    shots,
    language,
    params.preset,
    params.visualDefaults,
    undefined,
    codeAssetIds
  )
  const ffmpeg = await deps.resolveCommand('ffmpeg')
  let audioStemFiles: string[] = []
  let masterAudioFile: string | undefined
  if (ffmpeg) {
    const mood: AudioMood =
      shots.map((shot) => shotHud(shot)?.musicMood).find((m): m is AudioMood => m !== undefined) ??
      'curious'
    const narrationClips = basePlan.productionPlan.scenes
      .map((scene) =>
        scene.narrationFile
          ? {
              startSeconds: scene.startFrame / basePlan.productionPlan.fps,
              filePath: join(staged, scene.narrationFile)
            }
          : null
      )
      .filter((entry): entry is { startSeconds: number; filePath: string } => entry !== null)
    const sfxPlacements: TimedSfxPlacement[] = []
    for (const [index, scene] of basePlan.productionPlan.scenes.entries()) {
      const startSec = scene.startFrame / basePlan.productionPlan.fps
      const durSec = scene.durationFrames / basePlan.productionPlan.fps
      const cues = shotHud(shots[index]!)?.sfxCues ?? []
      for (const cue of cues) {
        sfxPlacements.push({ atSeconds: startSec + cue.at * durSec, type: cue.type })
      }
    }
    const mastered = await buildMotion3dAudioStems({
      staged,
      projectDir,
      durationSeconds: project.durationSeconds,
      mood,
      narrationClips,
      sfxPlacements,
      ffmpeg,
      deps,
      signal
    }).catch(() => null)
    if (mastered) {
      audioStemFiles = mastered.files
      masterAudioFile = mastered.manifest.stems.master
    }
  }
  const source = masterAudioFile
    ? buildMotion3dComposition(
        project,
        shots,
        language,
        params.preset,
        params.visualDefaults,
        masterAudioFile,
        codeAssetIds
      )
    : basePlan
  const { width, height, fps, scenes } = source.productionPlan

  for (const [index, { renderedVisualFile, durationFrames }] of scenes.entries()) {
    if (renderedVisualFile) {
      const chart = shots[index].chart
      if (!chart) {
        throw new Error('video_studio_auto_3d_plan_invalid')
      }
      const outputDir = join(staged, dirname(renderedVisualFile))
      await mkdir(outputDir, { recursive: true })
      await renderRemotionScene({
        outputDir,
        fileName: basename(renderedVisualFile),
        width,
        height,
        fps,
        durationFrames,
        chart,
        deps,
        signal
      })
    }
  }
  const referencePath = 'references/motion-analysis.json'
  if (params.referenceAnalysis?.length) {
    await mkdir(join(staged, 'references'), { recursive: true })
    await writeFile(
      join(staged, referencePath),
      `${JSON.stringify(params.referenceAnalysis, null, 2)}\n`
    )
  }
  if (source.sceneModules.length > 0) {
    await mkdir(join(staged, 'scenes'), { recursive: true })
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
          transitionIn: shot.transitionIn,
          src: scenes[i].compositionFile,
          voiceover: shot.narration,
          voiceoverFile: scenes[i].narrationFile,
          assets: [
            ...new Set(shot.motion?.assets.map(({ assetId }) => assetId) ?? shot.assetIds ?? [])
          ],
          motionPresets: [],
          lockedSections: [],
          extra: {
            ...(shot.action ? { action: shot.action } : {}),
            ...(shot.evidence ? { evidence: shot.evidence.join(', ') } : {}),
            ...(scenes[i].engineReason ? { engine_reason: scenes[i].engineReason } : {}),
            ...(scenes[i].openMotionPresetFile
              ? { openmotion_preset: scenes[i].openMotionPresetFile }
              : {})
          }
        })),
        lockedSections: []
      })
    ),
    ...source.scenes.map((html, i) => writeFile(join(staged, scenes[i].compositionFile), html)),
    ...source.sceneModules.map(({ file, content }) =>
      writeFile(join(staged, file), content, 'utf8')
    ),
    ...scenes.map((scene, i) =>
      scene.sceneCodeFile
        ? Promise.resolve()
        : rm(join(staged, generatedSceneCodePath(i)), { force: true }).catch(() => {})
    )
  ])
  return [
    'index.html',
    'SCRIPT.md',
    'STORYBOARD.md',
    'stage.js',
    VIDEO_STUDIO_PRODUCTION_PLAN_FILE,
    ...(params.referenceAnalysis?.length ? [referencePath] : []),
    ...audioStemFiles,
    ...source.sceneModules.map(({ file }) => file),
    ...scenes.flatMap(({ compositionFile, narrationFile, renderedVisualFile }) =>
      [compositionFile, narrationFile, renderedVisualFile].filter(
        (path): path is string => path !== undefined
      )
    )
  ]
}
