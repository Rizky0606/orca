import { copyFile, mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { VideoEngineProcessDeps } from '../engines/video-render-engine'
import {
  findLibraryAudioFile,
  measureAudioLoudness,
  synthesizeProceduralSfxWav,
  TARGET_LRA,
  TARGET_LUFS,
  TARGET_TRUE_PEAK,
  type AudioMood,
  type LoudnessMeasurement,
  type SfxCueType
} from './motion3d-audio-library'

export type TimedSfxPlacement = {
  atSeconds: number
  type: SfxCueType
}

export type AudioMixManifest = {
  schemaVersion: 1
  mood: AudioMood
  targetLufs: number
  stems: {
    narration: string
    music?: string
    sfx?: string
    master?: string
  }
  musicSource?: string
  sfxCount: number
  loudness?: LoudnessMeasurement
}

export function buildDuckingAndLoudnormFilter(params: {
  hasMusic: boolean
  hasSfx: boolean
  musicVolume?: number
  sfxVolume?: number
}): string {
  const musicVol = params.musicVolume ?? 0.22
  const sfxVol = params.sfxVolume ?? 0.45
  const loudnorm = `loudnorm=I=${TARGET_LUFS}:TP=${TARGET_TRUE_PEAK}:LRA=${TARGET_LRA}`
  if (params.hasMusic && params.hasSfx) {
    return [
      '[0:a]asplit=2[narr][sc]',
      `[1:a]volume=${musicVol}[bgm]`,
      '[bgm][sc]sidechaincompress=threshold=0.03:ratio=6:attack=40:release=280[ducked]',
      `[2:a]volume=${sfxVol}[sfx]`,
      '[narr][ducked][sfx]amix=inputs=3:duration=first:dropout_transition=0:normalize=0[mixed]',
      `[mixed]${loudnorm}[out]`
    ].join(';')
  }
  if (params.hasMusic) {
    return [
      '[0:a]asplit=2[narr][sc]',
      `[1:a]volume=${musicVol}[bgm]`,
      '[bgm][sc]sidechaincompress=threshold=0.03:ratio=6:attack=40:release=280[ducked]',
      '[narr][ducked]amix=inputs=2:duration=first:dropout_transition=0:normalize=0[mixed]',
      `[mixed]${loudnorm}[out]`
    ].join(';')
  }
  if (params.hasSfx) {
    return [
      `[1:a]volume=${sfxVol}[sfx]`,
      '[0:a][sfx]amix=inputs=2:duration=first:dropout_transition=0:normalize=0[mixed]',
      `[mixed]${loudnorm}[out]`
    ].join(';')
  }
  return `[0:a]${loudnorm}[out]`
}

async function runFfmpegMix(params: {
  ffmpeg: string
  deps: VideoEngineProcessDeps
  inputs: string[]
  filterComplex: string
  outputPath: string
  signal: AbortSignal
  timeoutMs?: number
}): Promise<boolean> {
  const res = await params.deps.runProcess({
    program: params.ffmpeg,
    args: [
      '-nostdin',
      '-hide_banner',
      '-loglevel',
      'error',
      ...params.inputs,
      '-filter_complex',
      params.filterComplex,
      '-map',
      '[out]',
      '-ar',
      '48000',
      '-ac',
      '2',
      '-c:a',
      'pcm_s16le',
      '-y',
      params.outputPath
    ],
    timeoutMs: params.timeoutMs ?? 30_000,
    signal: params.signal
  })
  return res.code === 0
}

export async function buildMotion3dAudioStems(params: {
  staged: string
  projectDir?: string
  durationSeconds: number
  mood: AudioMood
  narrationClips: readonly { startSeconds: number; filePath: string }[]
  sfxPlacements: readonly TimedSfxPlacement[]
  ffmpeg: string
  deps: VideoEngineProcessDeps
  signal: AbortSignal
}): Promise<{ manifest: AudioMixManifest; files: string[] } | null> {
  const {
    staged,
    projectDir,
    durationSeconds,
    mood,
    narrationClips,
    sfxPlacements,
    ffmpeg,
    deps,
    signal
  } = params
  if (!narrationClips.length) {
    return null
  }
  const stemsDir = join(staged, 'assets', 'audio', 'stems')
  await mkdir(stemsDir, { recursive: true })
  const createdFiles: string[] = []

  const narrRel = 'assets/audio/stems/narration.wav'
  const narrPath = join(staged, narrRel)
  const narrDelays = narrationClips.map(({ startSeconds }, i) => {
    const ms = Math.max(0, Math.round(startSeconds * 1000))
    return `[${i}:a]aresample=48000,aformat=channel_layouts=stereo,adelay=${ms}|${ms}[n${i}]`
  })
  const narrMix = `${narrationClips.map((_, i) => `[n${i}]`).join('')}amix=inputs=${narrationClips.length}:duration=longest:dropout_transition=0:normalize=0,apad=whole_dur=${durationSeconds},atrim=0:${durationSeconds}[out]`
  if (
    !(await runFfmpegMix({
      ffmpeg,
      deps,
      inputs: narrationClips.flatMap(({ filePath }) => ['-i', filePath]),
      filterComplex: `${narrDelays.join(';')};${narrMix}`,
      outputPath: narrPath,
      signal
    }))
  ) {
    return null
  }
  createdFiles.push(narrRel)

  let musicRel: string | undefined
  let musicPath: string | undefined
  let musicSource: string | undefined
  const musicFound = await findLibraryAudioFile({ projectDir, kind: 'music', preferredName: mood })
  if (musicFound) {
    musicRel = 'assets/audio/stems/music.wav'
    musicPath = join(staged, musicRel)
    musicSource = musicFound.filePath
    const musicRes = await deps.runProcess({
      program: ffmpeg,
      args: [
        '-nostdin',
        '-hide_banner',
        '-loglevel',
        'error',
        '-stream_loop',
        '-1',
        '-i',
        musicFound.filePath,
        '-t',
        String(durationSeconds),
        '-ar',
        '48000',
        '-ac',
        '2',
        '-c:a',
        'pcm_s16le',
        '-y',
        musicPath
      ],
      timeoutMs: 20_000,
      signal
    })
    if (musicRes.code === 0) {
      createdFiles.push(musicRel)
      if (musicFound.licensePath) {
        await copyFile(musicFound.licensePath, join(stemsDir, 'MUSIC-LICENSE.txt')).catch(() => {})
        createdFiles.push('assets/audio/stems/MUSIC-LICENSE.txt')
      }
    } else {
      musicRel = undefined
      musicPath = undefined
    }
  }

  let sfxRel: string | undefined
  let sfxPath: string | undefined
  const boundedSfx = sfxPlacements.slice(0, 24)
  if (boundedSfx.length > 0) {
    const sfxClipPaths: string[] = []
    for (const [index, cue] of boundedSfx.entries()) {
      const lib = await findLibraryAudioFile({ projectDir, kind: 'sfx', preferredName: cue.type })
      if (lib) {
        sfxClipPaths.push(lib.filePath)
      } else {
        const tempSfx = join(stemsDir, `cue-${index + 1}-${cue.type}.wav`)
        await writeFile(tempSfx, synthesizeProceduralSfxWav(cue.type))
        sfxClipPaths.push(tempSfx)
      }
    }
    sfxRel = 'assets/audio/stems/sfx.wav'
    sfxPath = join(staged, sfxRel)
    const sfxDelays = boundedSfx.map(({ atSeconds }, i) => {
      const ms = Math.max(0, Math.round(atSeconds * 1000))
      return `[${i}:a]aresample=48000,aformat=channel_layouts=stereo,adelay=${ms}|${ms}[s${i}]`
    })
    const sfxMix = `${boundedSfx.map((_, i) => `[s${i}]`).join('')}amix=inputs=${boundedSfx.length}:duration=longest:dropout_transition=0:normalize=0,apad=whole_dur=${durationSeconds},atrim=0:${durationSeconds}[out]`
    if (
      await runFfmpegMix({
        ffmpeg,
        deps,
        inputs: sfxClipPaths.flatMap((file) => ['-i', file]),
        filterComplex: `${sfxDelays.join(';')};${sfxMix}`,
        outputPath: sfxPath,
        signal,
        timeoutMs: 20_000
      })
    ) {
      createdFiles.push(sfxRel)
    } else {
      sfxRel = undefined
      sfxPath = undefined
    }
  }

  const masterRel = 'assets/audio/stems/master.wav'
  const masterPath = join(staged, masterRel)
  const masterInputs = ['-i', narrPath]
  if (musicPath) {
    masterInputs.push('-i', musicPath)
  }
  if (sfxPath) {
    masterInputs.push('-i', sfxPath)
  }
  const masterOk = await runFfmpegMix({
    ffmpeg,
    deps,
    inputs: masterInputs,
    filterComplex: buildDuckingAndLoudnormFilter({
      hasMusic: Boolean(musicPath),
      hasSfx: Boolean(sfxPath)
    }),
    outputPath: masterPath,
    signal
  })

  let loudness: LoudnessMeasurement | undefined
  if (masterOk && (await stat(masterPath).catch(() => null))?.isFile()) {
    createdFiles.push(masterRel)
    loudness =
      (await measureAudioLoudness({ audioPath: masterPath, ffmpeg, deps, signal })) ?? undefined
  }

  const manifest: AudioMixManifest = {
    schemaVersion: 1,
    mood,
    targetLufs: TARGET_LUFS,
    stems: {
      narration: narrRel,
      ...(musicRel ? { music: musicRel } : {}),
      ...(sfxRel ? { sfx: sfxRel } : {}),
      ...(createdFiles.includes(masterRel) ? { master: masterRel } : {})
    },
    ...(musicSource ? { musicSource } : {}),
    sfxCount: boundedSfx.length,
    ...(loudness ? { loudness } : {})
  }
  const manifestRel = 'assets/audio/stems/mix-manifest.json'
  await writeFile(join(staged, manifestRel), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8')
  createdFiles.push(manifestRel)
  return { manifest, files: createdFiles }
}

export async function readAudioMixManifest(projectDir: string): Promise<AudioMixManifest | null> {
  const raw = await readFile(
    join(projectDir, 'assets', 'audio', 'stems', 'mix-manifest.json'),
    'utf8'
  ).catch(() => null)
  if (!raw) {
    return null
  }
  try {
    return JSON.parse(raw) as AudioMixManifest
  } catch {
    return null
  }
}
