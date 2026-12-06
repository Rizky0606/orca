import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { StoryBeatType } from '../../../shared/video-studio/video-studio-generation-contract'
import type { VideoStudioRenderQuality } from '../../../shared/video-studio/video-studio-project'
import {
  StyleProfileSchema,
  type StyleProfile
} from '../../../shared/video-studio/video-studio-style-contract'
import { getBuiltinStylePreset } from '../style/builtin-style-presets'
import type { OverlayStyle, WorldGridConfig } from './motion3d-editorial-spec'
import type { LIGHTING_PRESETS } from './motion3d-stage-spec'

export type LightingPresetId = (typeof LIGHTING_PRESETS)[number]

export type Motion3dLightingConfig = {
  background: string
  groundColor: string
  key: { color: string; intensity: number; position: [number, number, number] }
  rim: { color: string; intensity: number; position: [number, number, number] }
  ambient: { color: string; groundColor: string; intensity: number }
}

export const LIGHTING_PRESET_CONFIGS: Record<LightingPresetId, Motion3dLightingConfig> = {
  'studio-warm': {
    background: '#242220',
    groundColor: '#3a342e',
    key: { color: '#ffefd9', intensity: 3.1, position: [4, 7, 6] },
    rim: { color: '#cfe4ff', intensity: 1.3, position: [-5, 3, -5] },
    ambient: { color: '#fff3e2', groundColor: '#5c544b', intensity: 1.8 }
  },
  'cool-blue': {
    background: '#141e2e',
    groundColor: '#22324a',
    key: { color: '#dceeff', intensity: 3, position: [5, 8, 5] },
    rim: { color: '#7cb8ff', intensity: 1.6, position: [-5, 4, -4] },
    ambient: { color: '#dbeafe', groundColor: '#3b4f6b', intensity: 1.7 }
  },
  'neon-night': {
    background: '#0d1122',
    groundColor: '#181e36',
    key: { color: '#60e5ff', intensity: 2.8, position: [4, 6, 6] },
    rim: { color: '#ff5fd2', intensity: 2.1, position: [-5, 3, -4] },
    ambient: { color: '#93c5fd', groundColor: '#241c3b', intensity: 1.25 }
  },
  'soft-pastel': {
    background: '#f5f0fa',
    groundColor: '#e9e1f2',
    key: { color: '#fff8ee', intensity: 2.4, position: [3, 7, 6] },
    rim: { color: '#d9c8ff', intensity: 1.2, position: [-4, 4, -5] },
    ambient: { color: '#ffffff', groundColor: '#c9c2d6', intensity: 2.1 }
  },
  'editorial-paper': {
    background: '#f5f2e8',
    groundColor: '#efeae0',
    key: { color: '#fffbf2', intensity: 2.35, position: [5, 8, 6] },
    rim: { color: '#e2ecf8', intensity: 0.95, position: [-5, 4, -5] },
    ambient: { color: '#ffffff', groundColor: '#d9d2c3', intensity: 2.25 }
  },
  'selam-ocean': {
    background: '#eef3f5',
    groundColor: '#e4ecef',
    key: { color: '#f8fcff', intensity: 2.4, position: [5, 8, 6] },
    rim: { color: '#99f6e4', intensity: 1.05, position: [-5, 4, -5] },
    ambient: { color: '#ffffff', groundColor: '#c9d7dc', intensity: 2.2 }
  },
  'midnight-lab': {
    background: '#0b1120',
    groundColor: '#111b30',
    key: { color: '#fff3e0', intensity: 2.95, position: [5, 8, 6] },
    rim: { color: '#60a5fa', intensity: 1.8, position: [-5, 4, -5] },
    ambient: { color: '#dbeafe', groundColor: '#1e293b', intensity: 1.55 }
  }
}

export const BEAT_MOTION_SPEEDS: Record<StoryBeatType, number> = {
  hook: 1.35,
  misconception: 1.1,
  setup: 1,
  mechanism: 0.85,
  twist: 1.2,
  payoff: 1.05,
  closing: 0.9
}

export type Motion3dVisualDefaults = {
  background?: string
  ground?: { color: string; height?: number }
  grid?: WorldGridConfig
  lightingPreset?: LightingPresetId
  renderMode?: 'standard' | 'toon'
  outlineColor?: string
  overlayStyle?: OverlayStyle
  brandTag?: string
  postProcess?: { bloom?: boolean; depthOfField?: boolean }
  draftMode?: boolean
}

function inferLightingPresetFromStyle(style: StyleProfile): LightingPresetId {
  const lighting = style.visual.lighting.toLowerCase()
  if (lighting.includes('neon') || lighting.includes('dark') || lighting.includes('night')) {
    return 'neon-night'
  }
  if (lighting.includes('cool') || lighting.includes('blue')) {
    return 'cool-blue'
  }
  if (lighting.includes('pastel')) {
    return 'soft-pastel'
  }
  if (lighting.includes('editorial') || lighting.includes('flat')) {
    return 'editorial-paper'
  }
  return 'studio-warm'
}

export const MIDNIGHT_LAB_HUD_VISUAL_DEFAULTS: Motion3dVisualDefaults = {
  background: '#0b1120',
  ground: { color: '#111b30', height: 0 },
  grid: { enabled: true, color: '#243554', opacity: 0.32, cellSize: 0.7, size: 24 },
  lightingPreset: 'midnight-lab',
  renderMode: 'standard',
  overlayStyle: 'lab-hud',
  postProcess: { bloom: true, depthOfField: false },
  draftMode: false
}

export function resolveMotion3dVisualDefaults(params: {
  styleProfile?: StyleProfile | null
  quality?: VideoStudioRenderQuality
  renderModeOverride?: 'standard' | 'toon'
}): Motion3dVisualDefaults {
  const { styleProfile, quality = 'draft', renderModeOverride } = params
  const envMode = process.env.ORCA_VIDEO_STUDIO_RENDER_MODE?.trim()
  const draftMode = quality === 'draft'
  const styleToon =
    styleProfile !== undefined &&
    styleProfile !== null &&
    /toon|cel|flat/i.test(styleProfile.visual.renderingStyle)
  const renderMode: 'standard' | 'toon' =
    renderModeOverride ??
    (envMode === 'toon' || envMode === 'standard' ? envMode : styleToon ? 'toon' : 'standard')

  if (!styleProfile) {
    return {
      ...MIDNIGHT_LAB_HUD_VISUAL_DEFAULTS,
      renderMode,
      draftMode,
      postProcess: { bloom: !draftMode, depthOfField: false }
    }
  }

  const allowBloom =
    !draftMode &&
    !styleProfile.effects.bannedEffects.some((effect) => /bloom|glow/i.test(effect)) &&
    styleProfile.effects.allowedEffects.some((effect) => /bloom|glow/i.test(effect))

  return {
    background: styleProfile.visual.palette.background,
    ground: { color: styleProfile.visual.palette.surface, height: 0 },
    lightingPreset: inferLightingPresetFromStyle(styleProfile),
    renderMode,
    outlineColor: styleProfile.visual.palette.primaryText,
    draftMode,
    postProcess: {
      bloom: allowBloom,
      depthOfField: false
    }
  }
}

export async function loadProjectStyleProfile(
  projectDir: string,
  styleProfileId?: string
): Promise<StyleProfile | null> {
  const raw = await readFile(join(projectDir, 'styles', 'style-profile.json'), 'utf8').catch(
    () => null
  )
  if (raw) {
    try {
      const parsed = StyleProfileSchema.safeParse(JSON.parse(raw))
      if (parsed.success) {
        return parsed.data
      }
    } catch {
      // Fall back to builtin preset if file is malformed.
    }
  }
  return styleProfileId ? (getBuiltinStylePreset(styleProfileId) ?? null) : null
}

export function motionSpeedForBeat(beat?: StoryBeatType): number {
  return beat ? BEAT_MOTION_SPEEDS[beat] : 1
}
