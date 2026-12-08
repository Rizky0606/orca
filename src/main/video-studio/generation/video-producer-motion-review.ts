import { waitForPromiseWithSignal } from '../../../shared/concurrency/abort-signal-reason'
import type { VideoEngineProcessDeps } from '../engines/video-render-engine'
import type { CreativeReviewResult, CreativeReviewScene } from './video-studio-creative-qa'

export async function reviewGeneratedVideoMotion({
  outputPath,
  scenes,
  deps,
  signal
}: {
  outputPath: string
  scenes: readonly CreativeReviewScene[]
  deps: VideoEngineProcessDeps
  signal: AbortSignal
}): Promise<CreativeReviewResult> {
  const incomplete: CreativeReviewResult = {
    status: 'manual',
    reason: 'Could not verify motion in the rendered draft. Review it before exporting.',
    findings: []
  }
  const samplingSignal = AbortSignal.any([signal, AbortSignal.timeout(45_000)])
  const findings: CreativeReviewResult['findings'] = []
  const fallbackFindings: CreativeReviewResult['findings'] = []
  try {
    const ffmpeg = await waitForPromiseWithSignal(deps.resolveCommand('ffmpeg'), samplingSignal)
    if (!ffmpeg) {
      return incomplete
    }
    for (const {
      sceneId,
      startSeconds,
      durationSeconds,
      actionTimes,
      usesFallbackMotion
    } of scenes) {
      const beat = actionTimes?.[Math.floor(actionTimes.length / 2)] ?? durationSeconds / 2
      const atSeconds = startSeconds + beat
      if (usesFallbackMotion) {
        fallbackFindings.push({
          sceneId,
          atSeconds,
          message:
            'Three.js choreography could not be generated or repaired; this scene uses fallback motion.'
        })
        continue
      }
      const edge = Math.min(0.3, durationSeconds * 0.15)
      const span = Math.min(1.5, durationSeconds - edge * 2)
      const start =
        startSeconds + Math.max(edge, Math.min(beat - span / 2, durationSeconds - span - edge))
      // HUD and word highlights should not count as motion of the subject.
      const filter = `crop=iw:ih*0.48:0:ih*0.24,scale=160:-2:flags=area,fps=12,freezedetect=n=-45dB:d=${(span * 0.75).toFixed(6)}`
      const result = await deps.runProcess({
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
          '-enable_drefs',
          '0',
          '-use_absolute_path',
          '0',
          '-threads',
          '2',
          '-ss',
          start.toFixed(6),
          '-t',
          span.toFixed(6),
          '-i',
          outputPath,
          '-map',
          '0:V:0',
          '-an',
          '-sn',
          '-dn',
          '-filter_threads',
          '1',
          '-vf',
          filter,
          '-f',
          'null',
          '-'
        ],
        timeoutMs: 8_000,
        signal: samplingSignal
      })
      samplingSignal.throwIfAborted()
      const frames = Number([...result.stdout.matchAll(/^frame=\s*(\d+)\s*$/gm)].at(-1)?.[1])
      if (result.code !== 0 || result.timedOut || !(frames >= 2)) {
        return incomplete
      }
      if (result.stderr.includes('lavfi.freezedetect.freeze_start:')) {
        findings.push({
          sceneId,
          atSeconds,
          message:
            'The subject area barely changes around the action beat. Make the intended action visible at this moment, not just the caption or overlay.'
        })
      }
    }
  } catch {
    signal.throwIfAborted()
    return incomplete
  }
  signal.throwIfAborted()
  if (findings.length) {
    return { status: 'revision', findings }
  }
  if (fallbackFindings.length) {
    return {
      status: 'manual',
      reason: 'Review the fallback animation before exporting.',
      findings: fallbackFindings
    }
  }
  return { status: 'passed', findings: [] }
}
