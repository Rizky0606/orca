import { readdir } from 'node:fs/promises'
import { dirname, extname, join } from 'node:path'
import * as z from 'zod'
import type { VideoEngineProcessDeps } from '../engines/video-render-engine'

export const AUDIO_MOODS = ['curious', 'playful', 'dramatic', 'calm', 'upbeat', 'neutral'] as const
export type AudioMood = (typeof AUDIO_MOODS)[number]

export const SFX_CUE_TYPES = ['click', 'slide', 'whoosh', 'pop', 'snap', 'chime', 'dive'] as const
export type SfxCueType = (typeof SFX_CUE_TYPES)[number]

export const SfxCueSchema = z.strictObject({
  at: z.number().min(0).max(1),
  type: z.enum(SFX_CUE_TYPES)
})
export type SfxCue = z.infer<typeof SfxCueSchema>

export type LoudnessMeasurement = {
  integratedLufs: number
  truePeakDbtp: number
  loudnessRangeLu: number
}

export const TARGET_LUFS = -14
export const TARGET_TRUE_PEAK = -1.5
export const TARGET_LRA = 11

function isAudioFile(name: string): boolean {
  const ext = extname(name).toLowerCase()
  return ext === '.wav' || ext === '.mp3' || ext === '.ogg'
}

export async function findLibraryAudioFile(params: {
  projectDir?: string
  kind: 'music' | 'sfx'
  preferredName: string
}): Promise<{ filePath: string; licensePath?: string } | null> {
  const { projectDir, kind, preferredName } = params
  const roots = [
    process.env.ORCA_VIDEO_STUDIO_AUDIO_LIBRARY?.trim(),
    projectDir ? join(projectDir, 'library') : undefined,
    projectDir ? join(dirname(projectDir), 'library') : undefined
  ].filter((entry): entry is string => Boolean(entry))

  const needle = preferredName.toLowerCase()
  for (const root of roots) {
    const dir = join(root, kind)
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => [])
    const audioFiles = entries.filter((entry) => entry.isFile() && isAudioFile(entry.name))
    if (!audioFiles.length) {
      continue
    }
    const matched =
      audioFiles.find((entry) => entry.name.toLowerCase().includes(needle)) ??
      (kind === 'music' ? audioFiles[0] : undefined)
    if (!matched) {
      continue
    }
    const licenseCandidate = entries.find((entry) => entry.isFile() && /^license/i.test(entry.name))
    return {
      filePath: join(dir, matched.name),
      ...(licenseCandidate ? { licensePath: join(dir, licenseCandidate.name) } : {})
    }
  }
  return null
}

/** Synthesizes a short mono 16-bit PCM WAV cue as fallback when no CC0 SFX file is installed. */
export function synthesizeProceduralSfxWav(type: SfxCueType): Buffer {
  const sampleRate = 24_000
  const durationSec = type === 'whoosh' || type === 'slide' ? 0.22 : type === 'dive' ? 0.16 : 0.09
  const sampleCount = Math.floor(sampleRate * durationSec)
  const dataBytes = sampleCount * 2
  const buffer = Buffer.alloc(44 + dataBytes)
  buffer.write('RIFF', 0, 'ascii')
  buffer.writeUInt32LE(36 + dataBytes, 4)
  buffer.write('WAVE', 8, 'ascii')
  buffer.write('fmt ', 12, 'ascii')
  buffer.writeUInt32LE(16, 16)
  buffer.writeUInt16LE(1, 20)
  buffer.writeUInt16LE(1, 22)
  buffer.writeUInt32LE(sampleRate, 24)
  buffer.writeUInt32LE(sampleRate * 2, 28)
  buffer.writeUInt16LE(2, 32)
  buffer.writeUInt16LE(16, 34)
  buffer.write('data', 36, 'ascii')
  buffer.writeUInt32LE(dataBytes, 40)

  for (let i = 0; i < sampleCount; i += 1) {
    const t = i / sampleRate
    const progress = i / sampleCount
    const envelope = Math.sin(Math.PI * Math.min(1, progress * 1.15)) * (1 - progress)
    let sample = 0
    if (type === 'click' || type === 'snap') {
      const freq = type === 'snap' ? 1400 - 900 * progress : 950
      sample = Math.sin(2 * Math.PI * freq * t) * Math.exp(-progress * 10)
    } else if (type === 'pop') {
      sample = Math.sin(2 * Math.PI * (240 + 520 * progress) * t) * envelope
    } else if (type === 'dive') {
      // Soft two-step underwater bubble "blub" pitch rise for Selam dive transitions.
      const freq =
        progress < 0.45 ? 190 + 260 * (progress / 0.45) : 340 + 380 * ((progress - 0.45) / 0.55)
      sample = Math.sin(2 * Math.PI * freq * t) * envelope * 0.85
    } else if (type === 'chime') {
      sample =
        (Math.sin(2 * Math.PI * 880 * t) + 0.5 * Math.sin(2 * Math.PI * 1320 * t)) * envelope * 0.5
    } else {
      const sweep =
        type === 'whoosh' ? 280 + 700 * Math.sin(Math.PI * progress) : 420 - 180 * progress
      sample = Math.sin(2 * Math.PI * sweep * t) * envelope * 0.65
    }
    const clamped = Math.max(-1, Math.min(1, sample * 0.45))
    buffer.writeInt16LE(Math.round(clamped * 32767), 44 + i * 2)
  }
  return buffer
}

export function parseLoudnormJsonOutput(stderr: string): LoudnessMeasurement | null {
  const start = stderr.lastIndexOf('{')
  const end = stderr.lastIndexOf('}')
  if (start === -1 || end <= start) {
    return null
  }
  try {
    const parsed = JSON.parse(stderr.slice(start, end + 1)) as Record<string, unknown>
    const integratedLufs = Number(parsed.input_i)
    const truePeakDbtp = Number(parsed.input_tp)
    const loudnessRangeLu = Number(parsed.input_lra)
    if (!Number.isFinite(integratedLufs) || !Number.isFinite(truePeakDbtp)) {
      return null
    }
    return {
      integratedLufs: Math.round(integratedLufs * 100) / 100,
      truePeakDbtp: Math.round(truePeakDbtp * 100) / 100,
      loudnessRangeLu: Number.isFinite(loudnessRangeLu)
        ? Math.round(loudnessRangeLu * 100) / 100
        : 0
    }
  } catch {
    return null
  }
}

export async function measureAudioLoudness(params: {
  audioPath: string
  ffmpeg: string
  deps: VideoEngineProcessDeps
  signal: AbortSignal
}): Promise<LoudnessMeasurement | null> {
  const result = await params.deps.runProcess({
    program: params.ffmpeg,
    args: [
      '-nostdin',
      '-hide_banner',
      '-protocol_whitelist',
      'file',
      '-i',
      params.audioPath,
      '-af',
      `loudnorm=I=${TARGET_LUFS}:TP=${TARGET_TRUE_PEAK}:LRA=${TARGET_LRA}:print_format=json`,
      '-f',
      'null',
      '-'
    ],
    timeoutMs: 20_000,
    signal: params.signal
  })
  return result.code === 0 ? parseLoudnormJsonOutput(result.stderr) : null
}
