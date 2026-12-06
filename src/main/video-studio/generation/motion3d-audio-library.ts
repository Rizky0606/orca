import { copyFile, readdir, writeFile } from 'node:fs/promises'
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

function allocateMonoPcmWav(sampleRate: number, sampleCount: number): Buffer {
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
  return buffer
}

/** Synthesizes a short mono 16-bit PCM WAV cue as fallback when no CC0 SFX file is installed. */
export function synthesizeProceduralSfxWav(type: SfxCueType): Buffer {
  const sampleRate = 24_000
  const durationSec = type === 'whoosh' || type === 'slide' ? 0.22 : type === 'dive' ? 0.16 : 0.09
  const sampleCount = Math.floor(sampleRate * durationSec)
  const buffer = allocateMonoPcmWav(sampleRate, sampleCount)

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

const AMBIENT_CHORDS: Record<AudioMood, readonly [number, number, number, number]> = {
  curious: [146.83, 220, 293.66, 329.63],
  neutral: [146.83, 220, 293.66, 329.63],
  dramatic: [130.81, 196, 261.63, 311.13],
  playful: [174.61, 220, 261.63, 329.63],
  upbeat: [174.61, 220, 261.63, 329.63],
  calm: [110, 164.81, 220, 261.63]
}

/** Synthesizes a warm ambient synth pad WAV as fallback when library/music has no CC0 track. */
export function synthesizeProceduralAmbientBgmWav(
  mood: AudioMood,
  durationSeconds: number
): Buffer {
  const sampleRate = 24_000
  const clampedSec = Math.max(1, Math.min(180, Math.ceil(durationSeconds)))
  const sampleCount = sampleRate * clampedSec
  const buffer = allocateMonoPcmWav(sampleRate, sampleCount)
  const [f0, f1, f2, f3] = AMBIENT_CHORDS[mood]
  const fadeInSec = Math.min(1.2, clampedSec * 0.2)
  const fadeOutSec = Math.min(2, clampedSec * 0.25)

  for (let i = 0; i < sampleCount; i += 1) {
    const t = i / sampleRate
    const fadeIn = fadeInSec > 0 ? Math.min(1, t / fadeInSec) : 1
    const fadeOut = fadeOutSec > 0 ? Math.min(1, (clampedSec - t) / fadeOutSec) : 1
    const swell = 0.78 + 0.22 * Math.sin(2 * Math.PI * 0.14 * t)
    const pulse = 0.9 + 0.1 * Math.sin(2 * Math.PI * 1.15 * t)
    const pad =
      0.42 * Math.sin(2 * Math.PI * f0 * t) +
      0.26 * Math.sin(2 * Math.PI * f1 * t + 0.4) +
      0.19 * Math.sin(2 * Math.PI * f2 * t + 1.1) +
      0.13 * Math.sin(2 * Math.PI * f3 * t + 2) * (0.5 + 0.5 * Math.sin(2 * Math.PI * 0.08 * t))
    const sample = Math.max(-1, Math.min(1, pad * swell * pulse * fadeIn * fadeOut * 0.28))
    buffer.writeInt16LE(Math.round(sample * 32767), 44 + i * 2)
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

async function transcodeMusicStem(params: {
  ffmpeg: string
  deps: VideoEngineProcessDeps
  inputPath: string
  loop: boolean
  durationSeconds: number
  outputPath: string
  signal: AbortSignal
}): Promise<boolean> {
  const { ffmpeg, deps, inputPath, loop, durationSeconds, outputPath, signal } = params
  const loopArgs = loop ? ['-stream_loop', '-1'] : []
  const args = [
    '-nostdin',
    '-hide_banner',
    '-loglevel',
    'error',
    ...loopArgs,
    '-i',
    inputPath,
    '-t',
    String(durationSeconds),
    '-ar',
    '48000',
    '-ac',
    '2',
    '-c:a',
    'pcm_s16le',
    '-y',
    outputPath
  ]
  const res = await deps.runProcess({ program: ffmpeg, args, timeoutMs: 20_000, signal })
  return res.code === 0
}

export async function prepareMusicStem(params: {
  staged: string
  stemsDir: string
  projectDir?: string
  mood: AudioMood
  durationSeconds: number
  ffmpeg: string
  deps: VideoEngineProcessDeps
  signal: AbortSignal
}): Promise<{ musicRel?: string; musicPath?: string; musicSource?: string; files: string[] }> {
  const { staged, stemsDir, projectDir, mood, durationSeconds, ffmpeg, deps, signal } = params
  const musicRel = 'assets/audio/stems/music.wav'
  const musicPath = join(staged, musicRel)
  const files: string[] = []
  const found = await findLibraryAudioFile({ projectDir, kind: 'music', preferredName: mood })
  if (
    found &&
    (await transcodeMusicStem({
      ffmpeg,
      deps,
      inputPath: found.filePath,
      loop: true,
      durationSeconds,
      outputPath: musicPath,
      signal
    }))
  ) {
    files.push(musicRel)
    if (found.licensePath) {
      await copyFile(found.licensePath, join(stemsDir, 'MUSIC-LICENSE.txt')).catch(() => {})
      files.push('assets/audio/stems/MUSIC-LICENSE.txt')
    }
    return { musicRel, musicPath, musicSource: found.filePath, files }
  }
  const ambientRaw = join(stemsDir, 'ambient-bgm-raw.wav')
  await writeFile(ambientRaw, synthesizeProceduralAmbientBgmWav(mood, durationSeconds))
  const ok = await transcodeMusicStem({
    ffmpeg,
    deps,
    inputPath: ambientRaw,
    loop: false,
    durationSeconds,
    outputPath: musicPath,
    signal
  })
  return ok
    ? { musicRel, musicPath, musicSource: `procedural:ambient:${mood}`, files: [musicRel] }
    : { files }
}
