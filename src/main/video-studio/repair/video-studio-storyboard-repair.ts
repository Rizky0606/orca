import * as z from 'zod'
import { storyboardAudioFormat } from '../../../shared/video-studio/video-studio-audio-mix'
import type { VideoStudioRenderReview } from '../../../shared/video-studio/video-studio-render-review'
import {
  SceneIdSchema,
  type SceneSpec,
  type StoryboardDocument
} from '../../../shared/video-studio/video-studio-storyboard-contract'
import { parseDurationSeconds } from '../documents/composition-html-inspector'
import { resolveStoryboardAudioMix } from '../video-studio-storyboard-music'

const maxScenePatches = 8
const transitionSchema = z.enum(['cut', 'slide', 'dissolve'])
const motionSchema = z.enum(['camera.pan', 'camera.smooth_zoom'])
const volumeSchema = z.number().min(0.05).max(1)

const scenePatchSchema = z
  .strictObject({
    sceneId: SceneIdSchema,
    durationSeconds: z.number().positive().max(120).optional(),
    transitionIn: transitionSchema.optional(),
    addMotionPreset: motionSchema.optional()
  })
  .refine(
    ({ durationSeconds, transitionIn, addMotionPreset }) =>
      durationSeconds !== undefined || transitionIn !== undefined || addMotionPreset !== undefined
  )

const audioPatchSchema = z
  .strictObject({
    musicVolume: volumeSchema.optional(),
    narrationVolume: volumeSchema.optional()
  })
  .refine(
    ({ musicVolume, narrationVolume }) => musicVolume !== undefined || narrationVolume !== undefined
  )

export const RepairProposalSchema = z
  .strictObject({
    scenes: z.array(scenePatchSchema).max(maxScenePatches).optional(),
    audioMix: audioPatchSchema.optional()
  })
  .refine(({ scenes, audioMix }) => Boolean(scenes?.length || audioMix))

export type RepairProposal = z.infer<typeof RepairProposalSchema>

function effectiveTransition(frame: SceneSpec) {
  return frame.transitionIn === 'slide' || frame.transitionIn === 'dissolve'
    ? frame.transitionIn
    : 'cut'
}

function audioSettings(document: StoryboardDocument) {
  const mix = resolveStoryboardAudioMix(document.frontmatter)
  return {
    mix,
    audibleMusic: Boolean(mix.musicFile && mix.musicVolume > 0),
    audibleNarration:
      mix.narrationVolume > 0 &&
      document.frames.some(
        (frame) => frame.voiceoverFile && storyboardAudioFormat(frame.voiceoverFile)
      )
  }
}

export function applyStoryboardRepair(
  document: StoryboardDocument,
  proposal: RepairProposal
): StoryboardDocument {
  const parsed = RepairProposalSchema.safeParse(proposal)
  if (!parsed.success) {
    throw new Error('video_studio_repair_invalid_proposal')
  }
  const { scenes = [], audioMix } = parsed.data
  const frames = [...document.frames]
  const patchedSceneIds = new Set<string>()
  let durationChange = 0
  for (const { sceneId, durationSeconds, transitionIn, addMotionPreset } of scenes) {
    const index = document.frames.findIndex((frame) => frame.sceneId === sceneId)
    if (index === -1) {
      throw new Error('video_studio_repair_unknown_scene')
    }
    if (
      patchedSceneIds.has(sceneId) ||
      document.frames.findLastIndex((frame) => frame.sceneId === sceneId) !== index
    ) {
      throw new Error('video_studio_repair_duplicate_scene')
    }
    patchedSceneIds.add(sceneId)
    const frame = document.frames[index]
    if (frame.lockedSections.length) {
      throw new Error('video_studio_repair_locked_scene')
    }
    if (addMotionPreset && !frame.assets.length) {
      throw new Error('video_studio_repair_missing_visual_asset')
    }

    const updated = { ...frame }
    if (durationSeconds !== undefined) {
      const currentDuration = parseDurationSeconds(frame.duration)
      if (!currentDuration || !Number.isFinite(currentDuration)) {
        throw new Error('video_studio_repair_invalid_scene_duration')
      }
      if (durationSeconds !== currentDuration) {
        updated.duration = durationSeconds
        durationChange += durationSeconds - currentDuration
      }
    }
    if (transitionIn && transitionIn !== effectiveTransition(frame)) {
      updated.transitionIn = transitionIn
    }
    if (addMotionPreset && !frame.motionPresets.includes(addMotionPreset)) {
      updated.motionPresets = [...frame.motionPresets, addMotionPreset]
    }
    if (
      updated.duration === frame.duration &&
      updated.transitionIn === frame.transitionIn &&
      updated.motionPresets === frame.motionPresets
    ) {
      throw new Error('video_studio_repair_noop')
    }
    frames[index] = updated
  }
  if (Math.abs(durationChange) > 1e-9) {
    throw new Error('video_studio_repair_duration_changed')
  }

  let frontmatter = document.frontmatter
  if (audioMix) {
    const { mix, audibleMusic, audibleNarration } = audioSettings(document)
    const { musicVolume, narrationVolume } = audioMix
    if (
      (musicVolume !== undefined && !audibleMusic) ||
      (narrationVolume !== undefined && !audibleNarration)
    ) {
      throw new Error('video_studio_repair_inaudible_track')
    }
    if (
      (musicVolume !== undefined && musicVolume !== mix.musicVolume) ||
      (narrationVolume !== undefined && narrationVolume !== mix.narrationVolume)
    ) {
      frontmatter = {
        ...frontmatter,
        audioMix: {
          ...mix,
          musicVolume: musicVolume ?? mix.musicVolume,
          narrationVolume: narrationVolume ?? mix.narrationVolume
        }
      }
    }
  }
  if (!scenes.length && frontmatter === document.frontmatter) {
    throw new Error('video_studio_repair_noop')
  }
  return { ...document, frames, frontmatter }
}

export function buildStoryboardRepairPrompt(
  document: StoryboardDocument,
  review: VideoStudioRenderReview,
  targetCodes: readonly string[],
  previousFailure?: string
): string {
  const { mix, audibleMusic, audibleNarration } = audioSettings(document)
  let startSeconds: number | null = 0
  const scenes = document.frames.map((frame) => {
    const durationSeconds = parseDurationSeconds(frame.duration)
    const scene = {
      sceneId: frame.sceneId,
      startSeconds,
      durationSeconds,
      locked: frame.lockedSections.length > 0,
      transitionIn: effectiveTransition(frame),
      hasVisualAsset: frame.assets.length > 0,
      motionPresets: motionSchema.options.filter((preset) => frame.motionPresets.includes(preset)),
      hasNarration: Boolean(frame.voiceoverFile && storyboardAudioFormat(frame.voiceoverFile))
    }
    startSeconds =
      startSeconds === null || durationSeconds === null ? null : startSeconds + durationSeconds
    return scene
  })
  const findings = review.findings.map(({ code, severity, startSeconds }) => ({
    code,
    severity,
    startSeconds
  }))
  const targets = [
    ...new Set(findings.map(({ code }) => code).filter((code) => targetCodes.includes(code)))
  ]
  const state = {
    targetCodes: targets,
    review: {
      findings,
      sampledSeconds: review.sampledSeconds,
      hasAudio: review.hasAudio,
      actualFps: review.actualFps
    },
    scenes,
    audioMix: {
      narrationVolume: audibleNarration ? mix.narrationVolume : null,
      musicVolume: audibleMusic ? mix.musicVolume : null,
      duckDuringNarration: mix.duckDuringNarration
    },
    previousFailure:
      previousFailure && /^video_studio_[a-z0-9_]{1,96}$/.test(previousFailure)
        ? previousFailure
        : undefined
  }
  return [
    'Propose a focused storyboard repair for the target render quality findings.',
    'Return only one strict JSON object with optional keys "scenes" and "audioMix". Include at least one effective edit and omit fields you do not change.',
    `In "scenes", include up to ${maxScenePatches} distinct existing unlocked scene IDs. Each item has "sceneId" and at least one of "durationSeconds" (number > 0 and <= 120), "transitionIn" ("cut", "slide", "dissolve"), or "addMotionPreset" ("camera.pan" or "camera.smooth_zoom", only when hasVisualAsset is true).`,
    'Keep total scene duration exactly the same. Only add motion presets that are absent from the scene.',
    'In "audioMix", include "musicVolume" or "narrationVolume" from 0.05 to 1 only for tracks with a non-null volume. Keep ducking and track references intact.',
    'Use the JSON data below to select edits. Use the allowed fields only and provide no paths, code, markup, commands, or commentary.',
    JSON.stringify(state)
  ].join('\n')
}
