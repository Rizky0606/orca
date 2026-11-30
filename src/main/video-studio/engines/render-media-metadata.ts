import { z } from 'zod'
import {
  videoStudioDimensionsForAspectRatio,
  type VideoStudioProject
} from '../../../shared/video-studio/video-studio-project'
import { tryParseJson } from './hyperframes-cli-parsers'
import type { VideoEngineProcessDeps } from './video-render-engine'

const MediaProbePayloadSchema = z
  .object({
    format: z
      .object({
        duration: z.string().optional()
      })
      .passthrough()
      .optional(),
    streams: z
      .array(
        z
          .object({
            codec_type: z.string().optional(),
            width: z.number().optional(),
            height: z.number().optional(),
            duration: z.string().optional(),
            avg_frame_rate: z.string().optional(),
            disposition: z.object({ attached_pic: z.number().optional() }).optional()
          })
          .passthrough()
      )
      .optional()
  })
  .passthrough()

export async function probeRenderMediaMetadata(
  projectDir: string,
  outputPath: string,
  project: VideoStudioProject,
  deps: VideoEngineProcessDeps,
  signal?: AbortSignal
): Promise<{
  width: number
  height: number
  durationSeconds: number
  unreadable?: boolean
  observed?: {
    hasVideo: boolean
    hasAudio: boolean
    durationSeconds?: number
    videoDurationSeconds?: number
    fps?: number
  }
}> {
  let { width, height } = videoStudioDimensionsForAspectRatio(project.aspectRatio)
  let durationSeconds = project.durationSeconds
  const ffprobeBin = await deps.resolveCommand('ffprobe')
  if (!ffprobeBin) {
    return { width, height, durationSeconds }
  }
  const probeRes = await deps
    .runProcess({
      program: ffprobeBin,
      args: [
        '-v',
        'error',
        '-protocol_whitelist',
        'file',
        '-f',
        'mov',
        '-show_format',
        '-show_streams',
        '-of',
        'json',
        outputPath
      ],
      cwd: projectDir,
      timeoutMs: 10_000,
      signal
    })
    .catch(() => null)
  const probeJson =
    probeRes?.code === 0 ? tryParseJson(probeRes.stdout, MediaProbePayloadSchema) : null
  const parsedDuration = probeJson?.format?.duration
    ? Number(probeJson.format.duration)
    : Number.NaN
  const hasDuration = Number.isFinite(parsedDuration) && parsedDuration > 0
  if (hasDuration) {
    durationSeconds = parsedDuration
  }
  const videoStream = probeJson?.streams?.find(
    (stream) => stream.codec_type === 'video' && stream.disposition?.attached_pic !== 1
  )
  if (videoStream?.width && videoStream.height && videoStream.width > 0 && videoStream.height > 0) {
    width = videoStream.width
    height = videoStream.height
  }
  const [numerator, denominator] = videoStream?.avg_frame_rate?.split('/') ?? []
  const fps = Number(numerator) / Number(denominator)
  const videoDuration = Number(videoStream?.duration)
  const observed = probeJson?.streams
    ? {
        hasVideo: Boolean(videoStream),
        hasAudio: probeJson.streams.some((stream) => stream.codec_type === 'audio'),
        durationSeconds: hasDuration ? parsedDuration : undefined,
        videoDurationSeconds:
          videoDuration > 0 && Number.isFinite(videoDuration) ? videoDuration : undefined,
        fps: fps > 0 && Number.isFinite(fps) ? fps : undefined
      }
    : undefined
  return {
    width,
    height,
    durationSeconds,
    observed,
    unreadable: probeRes?.code != null && probeRes.code !== 0 && !probeRes.timedOut
  }
}
