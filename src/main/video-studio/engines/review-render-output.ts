import { readFile } from 'node:fs/promises'
import type {
  VideoStudioRenderFinding,
  VideoStudioRenderReview
} from '../../../shared/video-studio/video-studio-render-review'
import { parseCompositionDurationFromHtml } from '../documents/composition-html-inspector'
import { resolveContainedPath } from '../video-studio-path-containment'
import type { probeRenderMediaMetadata } from './render-media-metadata'
import type { VideoEngineProcessDeps, VideoRenderRequest } from './video-render-engine'

type ObservedMedia = Awaited<ReturnType<typeof probeRenderMediaMetadata>>['observed']

export async function readExpectedRenderDuration(projectDir: string, request: VideoRenderRequest) {
  const path = await resolveContainedPath(projectDir, 'index.html').catch(() => null)
  const html = path ? await readFile(path, 'utf8').catch(() => '') : ''
  const duration = parseCompositionDurationFromHtml(html, 'root-composition')
  if (duration === null) {
    return undefined
  }
  return Math.min(request.endSeconds ?? duration, duration) - (request.startSeconds ?? 0)
}

const sampleFindings = [
  ['dark_segment', /\bblack_start:(-?[\d.]+)/g],
  ['static_segment', /\bfreeze_start:\s*(-?[\d.]+)/g],
  ['silent_segment', /\bsilence_start:\s*(-?[\d.]+)/g]
] as const

export async function reviewRenderOutput(params: {
  projectDir: string
  outputPath: string
  observed: ObservedMedia
  unreadable?: boolean
  expectedDuration?: number
  expectedFps: number
  deps: VideoEngineProcessDeps
  signal?: AbortSignal
}): Promise<VideoStudioRenderReview> {
  const {
    projectDir,
    outputPath,
    observed,
    unreadable,
    expectedDuration,
    expectedFps,
    deps,
    signal
  } = params
  signal?.throwIfAborted()
  const findings: VideoStudioRenderFinding[] = []
  const report: VideoStudioRenderReview = {
    findings,
    sampledSeconds: 0,
    hasAudio: observed?.hasAudio,
    actualFps: observed?.fps
  }
  if (!observed) {
    findings.push(
      unreadable
        ? { code: 'unreadable_output', severity: 'error' }
        : { code: 'probe_unavailable', severity: 'warning' }
    )
    return report
  }
  if (!observed.hasVideo) {
    findings.push({ code: 'missing_video', severity: 'error' })
    return report
  }
  const duration = observed.durationSeconds
  if (duration === undefined) {
    findings.push({ code: 'missing_duration', severity: 'error' })
    return report
  }
  const durationTolerance = Math.max(0.15, 2 / expectedFps)
  if (expectedDuration !== undefined && Math.abs(duration - expectedDuration) > durationTolerance) {
    findings.push({ code: 'duration_mismatch', severity: 'error' })
  }
  if (
    observed.videoDurationSeconds !== undefined &&
    duration - observed.videoDurationSeconds > durationTolerance
  ) {
    findings.push({
      code: 'video_ends_early',
      severity: 'error',
      startSeconds: observed.videoDurationSeconds
    })
  }
  if (observed.fps !== undefined && Math.abs(observed.fps - expectedFps) > 0.15) {
    findings.push({ code: 'frame_rate_mismatch', severity: 'warning' })
  }

  const ffmpeg = await deps.resolveCommand('ffmpeg')
  signal?.throwIfAborted()
  if (!ffmpeg) {
    findings.push({ code: 'sampling_unavailable', severity: 'warning' })
    return report
  }
  const sampleLength = duration <= 6 ? duration : 2
  const starts = duration <= 6 ? [0] : [0, duration / 2 - 1, duration - 2]
  for (const start of starts) {
    signal?.throwIfAborted()
    const sample = await deps
      .runProcess({
        program: ffmpeg,
        args: [
          '-hide_banner',
          '-nostdin',
          '-nostats',
          '-xerror',
          '-loglevel',
          'info',
          '-progress',
          'pipe:1',
          '-protocol_whitelist',
          'file',
          '-f',
          'mov',
          '-threads',
          '2',
          '-ss',
          String(start),
          '-i',
          outputPath,
          '-t',
          String(sampleLength),
          '-map',
          '0:V:0',
          '-vf',
          'scale=320:-2,blackdetect=d=0.8:pix_th=0.05,freezedetect=n=-60dB:d=1.1',
          ...(observed.hasAudio ? ['-map', '0:a:0', '-af', 'silencedetect=n=-50dB:d=1'] : []),
          '-f',
          'null',
          '-'
        ],
        cwd: projectDir,
        timeoutMs: 15_000,
        signal
      })
      .catch(() => null)
    signal?.throwIfAborted()
    if (!sample || sample.timedOut) {
      findings.push({ code: 'sampling_unavailable', severity: 'warning', startSeconds: start })
      continue
    }
    const progress = [...sample.stdout.matchAll(/^frame=\s*(\d+)\s*$/gm)].at(-1)
    if (sample.code !== 0 || Number(progress?.[1] ?? 0) < 1) {
      findings.push({ code: 'decode_failed', severity: 'error', startSeconds: start })
      continue
    }
    report.sampledSeconds += sampleLength
    for (const [code, pattern] of sampleFindings) {
      for (const match of sample.stderr.matchAll(pattern)) {
        const offset = Number(match[1])
        if (Number.isFinite(offset) && offset < sampleLength) {
          findings.push({ code, severity: 'warning', startSeconds: start + Math.max(0, offset) })
        }
      }
    }
  }
  return report
}
