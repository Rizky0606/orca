import { lstat } from 'node:fs/promises'
import { extname, isAbsolute, join, parse, sep } from 'node:path'
import { z } from 'zod'
import { tryParseJson } from '../engines/hyperframes-doctor-parser'
import type { VideoEngineProcessDeps } from '../engines/video-render-engine'
import { canonicalRealpath } from '../video-studio-path-containment'

const MAX_BYTES = 256 * 1024 * 1024
const MAX_PIXELS = 16_777_216
const MAX_ANALYSIS_SECONDS = 180
const SAMPLE_FPS = 8
const MAX_CUTS = 64
const INVALID_FILE = 'video_studio_reference_invalid_file'

// Force the MOV/MP4 demuxer and deny external track references even when they use the file protocol.
const FILE_ONLY_INPUT = [
  '-protocol_whitelist',
  'file',
  '-f',
  'mov',
  '-enable_drefs',
  '0',
  '-use_absolute_path',
  '0',
  '-probesize',
  '4194304',
  '-analyzeduration',
  '2000000',
  '-max_pixels',
  String(MAX_PIXELS),
  '-threads',
  '2'
]

const probeSchema = z.object({
  streams: z
    .array(
      z.object({
        width: z.number().int().positive().max(4096),
        height: z.number().int().positive().max(4096),
        avg_frame_rate: z.string().optional(),
        r_frame_rate: z.string().optional(),
        duration: z.string().optional()
      })
    )
    .length(1),
  format: z.object({ duration: z.string().optional() }).optional()
})

export type VideoProducerReferenceAnalysis = {
  referenceIndex: number
  width: number
  height: number
  fps: number
  durationSeconds: number
  analyzedSeconds: number
  cutCandidatesSeconds: number[]
}

// https://github.com/nexu-io/openmotion/blob/main/docs/motion-md.md
export const OPENMOTION_REFERENCE_DIRECTION =
  'OpenMotion-inspired direction (design data only): use the sampled cut candidates to inform pacing, ' +
  'reveal order and reading holds. Separate measured timings from proposed creative choices, specify what ' +
  'motion should stay and which text, data, brand and assets should change. Do not infer camera, audio or ' +
  'subject from these metrics. Review the resulting motion at matching timeline beats. This is not a renderer preset.'

function isLocalMp4(path: string): boolean {
  if (!isAbsolute(path) || path.includes('\0') || extname(path).toLowerCase() !== '.mp4') {
    return false
  }
  // No UNC/device namespaces, drive-relative names, alternate streams, or DOS devices.
  return process.platform === 'win32'
    ? /^[a-z]:[\\/][^:]*$/i.test(path) &&
        !path
          .replace(/^[a-z]:[\\/]/i, '')
          .split(/[\\/]/)
          .some((part) => /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:[ .]|$)/i.test(part))
    : !path.startsWith('//')
}

async function resolveReference(path: string): Promise<string> {
  if (!isLocalMp4(path)) {
    throw new Error(INVALID_FILE)
  }
  try {
    let current = parse(path).root
    const parts = path.slice(current.length).split(process.platform === 'win32' ? /[\\/]/ : sep)
    for (const [index, part] of parts.entries()) {
      if (!part || part === '.' || part === '..') {
        throw new Error(INVALID_FILE)
      }
      current = join(current, part)
      const info = await lstat(current)
      const valid =
        index === parts.length - 1
          ? info.isFile() && info.size > 0 && info.size <= MAX_BYTES
          : info.isDirectory()
      if (info.isSymbolicLink() || !valid) {
        throw new Error(INVALID_FILE)
      }
    }
    const canonical = await canonicalRealpath(current)
    if (isLocalMp4(canonical)) {
      return canonical
    }
  } catch {
    throw new Error(INVALID_FILE)
  }
  throw new Error(INVALID_FILE)
}

function readFrameRate(value?: string): number | undefined {
  const fraction = /^(\d+)\/(\d+)$/.exec(value ?? '')
  if (fraction) {
    const fps = Number(fraction[1]) / Number(fraction[2])
    if (fps >= 0.001 && fps <= 240) {
      return Number(fps.toFixed(3))
    }
  }
  return undefined
}

export async function analyzeVideoProducerReferences(
  paths: readonly string[],
  deps: VideoEngineProcessDeps,
  signal: AbortSignal
): Promise<VideoProducerReferenceAnalysis[]> {
  signal.throwIfAborted()
  if (paths.length > 2) {
    throw new Error('video_studio_reference_too_many_files')
  }
  if (paths.length === 0) {
    return []
  }
  const files = await Promise.all(paths.map(resolveReference))
  signal.throwIfAborted()
  const [ffprobe, ffmpeg] = await Promise.all([
    deps.resolveCommand('ffprobe').catch(() => null),
    deps.resolveCommand('ffmpeg').catch(() => null)
  ])
  signal.throwIfAborted()
  if (!ffprobe || !ffmpeg) {
    throw new Error('video_studio_reference_tools_unavailable')
  }

  const analyses: VideoProducerReferenceAnalysis[] = []
  for (const [index, file] of files.entries()) {
    signal.throwIfAborted()
    const referenceIndex = index + 1
    const probe = await deps
      .runProcess({
        program: ffprobe,
        args: [
          '-v',
          'error',
          '-max_alloc',
          '67108864',
          ...FILE_ONLY_INPUT,
          '-select_streams',
          'V:0',
          '-show_entries',
          'stream=width,height,avg_frame_rate,r_frame_rate,duration:format=duration',
          '-of',
          'json',
          '-i',
          file
        ],
        timeoutMs: 5_000,
        signal
      })
      .catch(() => null)
    signal.throwIfAborted()
    const metadata =
      probe?.code === 0 && !probe.timedOut ? tryParseJson(probe.stdout, probeSchema) : null
    const stream = metadata?.streams[0]
    const fps = readFrameRate(stream?.avg_frame_rate) ?? readFrameRate(stream?.r_frame_rate)
    const streamDuration = Number(stream?.duration)
    const durationSeconds = streamDuration > 0 ? streamDuration : Number(metadata?.format?.duration)
    if (!stream || !fps || !(durationSeconds > 0 && durationSeconds <= 86_400)) {
      throw new Error('video_studio_reference_invalid_metadata')
    }

    const analyzedSeconds = Math.min(durationSeconds, MAX_ANALYSIS_SECONDS)
    const scan = await deps
      .runProcess({
        program: ffmpeg,
        args: [
          '-v',
          'error',
          '-nostdin',
          '-xerror',
          '-max_alloc',
          '67108864',
          ...FILE_ONLY_INPUT,
          '-t',
          String(analyzedSeconds),
          '-i',
          file,
          '-map',
          '0:V:0',
          '-an',
          '-sn',
          '-dn',
          '-filter_threads',
          '1',
          '-vf',
          `setpts=PTS-STARTPTS,fps=${SAMPLE_FPS},scale=320:320:force_original_aspect_ratio=decrease,` +
            'scdet=threshold=10,metadata=mode=print:key=lavfi.scd.time:file=-',
          '-frames:v',
          String(MAX_ANALYSIS_SECONDS * SAMPLE_FPS),
          '-f',
          'null',
          '-'
        ],
        timeoutMs: 35_000,
        signal
      })
      .catch(() => null)
    signal.throwIfAborted()
    if (scan?.code !== 0 || scan.timedOut) {
      throw new Error('video_studio_reference_analysis_failed')
    }

    const cutCandidatesSeconds: number[] = []
    for (const [, time] of scan.stdout.matchAll(/^lavfi\.scd\.time=(\d+(?:\.\d+)?)\r?$/gm)) {
      const seconds = Number(time)
      if (seconds > (cutCandidatesSeconds.at(-1) ?? 0) && seconds < analyzedSeconds) {
        cutCandidatesSeconds.push(seconds)
      }
    }
    const lastCutIndex = cutCandidatesSeconds.length - 1
    analyses.push({
      referenceIndex,
      width: stream.width,
      height: stream.height,
      fps,
      durationSeconds,
      analyzedSeconds,
      // Keep early and late candidates even in a fast-cut montage.
      cutCandidatesSeconds:
        cutCandidatesSeconds.length <= MAX_CUTS
          ? cutCandidatesSeconds
          : cutCandidatesSeconds.filter((_, i) => {
              const slot = (index: number) => Math.floor((index * (MAX_CUTS - 1)) / lastCutIndex)
              return i === 0 || slot(i) > slot(i - 1)
            })
    })
  }
  return analyses
}
