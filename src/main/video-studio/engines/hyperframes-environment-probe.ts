import { join } from 'node:path'
import type { VideoStudioMissingTool } from '../../../shared/video-studio/video-studio-rpc-contract'
import {
  HYPERFRAMES_PINNED_VERSION,
  checkHyperFramesVersionCompatibility,
  parseHyperFramesDoctorJson,
  parseHyperFramesVersionOutput,
  parseNodeMajor
} from './hyperframes-cli-parsers'
import type {
  HyperFramesEnvironmentReport,
  VideoEngineProcessDeps,
  VideoProbeOptions
} from './video-render-engine'

export type HyperFramesInvocation = {
  program: string
  prefixArgs: string[]
  source: 'managed' | 'local-bin' | 'path' | 'npx'
}

function buildManagedCandidatePaths(options: VideoProbeOptions): string[] {
  const candidates: string[] = []
  if (options.managedPaths) {
    candidates.push(...options.managedPaths)
  }
  const explicitBin = process.env.ORCA_HYPERFRAMES_BIN?.trim()
  if (explicitBin) {
    candidates.push(explicitBin)
  }
  const resourcesPath =
    'resourcesPath' in process && typeof process.resourcesPath === 'string'
      ? process.resourcesPath
      : undefined
  if (resourcesPath) {
    candidates.push(
      join(resourcesPath, 'video-studio', 'runtime', 'node_modules', '.bin', 'hyperframes')
    )
  }
  return candidates
}

async function resolveHyperFramesInvocation(
  deps: VideoEngineProcessDeps,
  options: VideoProbeOptions = {}
): Promise<HyperFramesInvocation | null> {
  for (const candidate of buildManagedCandidatePaths(options)) {
    const resolved = await deps.resolveCommand(candidate)
    if (resolved) {
      return { program: resolved, prefixArgs: [], source: 'managed' }
    }
  }

  if (options.projectDir) {
    const localBin = join(options.projectDir, 'node_modules', '.bin', 'hyperframes')
    const resolvedLocal = await deps.resolveCommand(localBin)
    if (resolvedLocal) {
      return { program: resolvedLocal, prefixArgs: [], source: 'local-bin' }
    }
  }

  const direct = await deps.resolveCommand('hyperframes')
  return direct ? { program: direct, prefixArgs: [], source: 'path' } : null
}

export async function probeHyperFramesEnvironment(
  deps: VideoEngineProcessDeps,
  options: VideoProbeOptions = {}
): Promise<HyperFramesEnvironmentReport> {
  await deps.hydrateShellPath(true)
  const [nodeBin, ffmpegBin, ffprobeBin, hfInvocation] = await Promise.all([
    deps.resolveCommand('node'),
    deps.resolveCommand('ffmpeg'),
    deps.resolveCommand('ffprobe'),
    resolveHyperFramesInvocation(deps, options)
  ])

  const missingTools: VideoStudioMissingTool[] = []
  const missingDetails: string[] = []
  const nodeRes = nodeBin
    ? await deps.runProcess({ program: nodeBin, args: ['-v'], timeoutMs: 5000 }).catch(() => null)
    : null
  const major = nodeRes ? parseNodeMajor(nodeRes.stdout) : null
  const nodeOk = major !== null && major >= 22
  if (!nodeOk) {
    missingTools.push('node22')
    missingDetails.push('node22')
  }
  if (!ffmpegBin) {
    missingTools.push('ffmpeg')
    missingDetails.push('ffmpeg')
  }

  if (!hfInvocation) {
    missingTools.push('hyperframes')
    missingDetails.push('hyperframes')
    if (!ffprobeBin) {
      missingDetails.push('ffprobe')
    }
    return {
      engine: 'hyperframes',
      available: false,
      status: 'missing-tools',
      missingTools,
      missingDetails,
      doctorOk: false,
      pinnedVersion: HYPERFRAMES_PINNED_VERSION,
      versionCompatibility: 'missing',
      resolutionSource: 'missing',
      summary: `HyperFrames CLI ${HYPERFRAMES_PINNED_VERSION} not found on PATH. Install pinned hyperframes@${HYPERFRAMES_PINNED_VERSION} (requires Node 22+, FFmpeg, and FFprobe).`
    }
  }

  const doctorRes = await deps
    .runProcess({
      program: hfInvocation.program,
      args: [...hfInvocation.prefixArgs, 'doctor', '--json'],
      timeoutMs: 15_000
    })
    .catch(() => null)
  const doctor = doctorRes ? parseHyperFramesDoctorJson(doctorRes.stdout) : null

  let detectedVersion = doctor?.detectedVersion
  if (!detectedVersion) {
    const versionRes = await deps
      .runProcess({
        program: hfInvocation.program,
        args: [...hfInvocation.prefixArgs, '--version'],
        timeoutMs: 5000
      })
      .catch(() => null)
    detectedVersion = versionRes
      ? (parseHyperFramesVersionOutput(versionRes.stdout) ?? undefined)
      : undefined
  }

  const versionCompatibility = checkHyperFramesVersionCompatibility(detectedVersion)

  if (doctor?.ffmpegOk === false && !missingTools.includes('ffmpeg')) {
    missingTools.push('ffmpeg')
    if (!missingDetails.includes('ffmpeg')) {
      missingDetails.push('ffmpeg')
    }
  }
  const ffprobeOk =
    doctor?.ffprobeOk === true || (doctor?.ffprobeOk !== false && Boolean(ffprobeBin))
  if (!ffprobeOk) {
    if (!missingDetails.includes('ffprobe')) {
      missingDetails.push('ffprobe')
    }
    if (!missingTools.includes('ffmpeg')) {
      missingTools.push('ffmpeg')
    }
  }
  if (doctor?.chromeOk === false && !missingDetails.includes('chrome')) {
    missingDetails.push('chrome')
  }

  const hasDoctorChecks = Boolean(doctor && doctor.checks.length > 0)
  const doctorOk = hasDoctorChecks
    ? Boolean(
        nodeOk &&
        doctor?.ffmpegOk !== false &&
        doctor?.ffprobeOk !== false &&
        doctor?.chromeOk !== false &&
        doctor?.cliBinaryOk !== false
      )
    : Boolean(doctor?.ok) && doctor?.ffmpegOk !== false && ffprobeOk && nodeOk

  const available = missingTools.length === 0 && missingDetails.length === 0 && doctorOk
  if (!available) {
    const detailList = missingDetails.length > 0 ? missingDetails : missingTools
    const versionNote =
      versionCompatibility === 'unverified' && detectedVersion
        ? ` (CLI ${detectedVersion} is unverified; pinned to ${HYPERFRAMES_PINNED_VERSION})`
        : ''
    const hasFfmpegIssue = detailList.some((item) => /\bff(mpeg|probe)\b/i.test(item))
    const installHint = hasFfmpegIssue
      ? process.platform === 'win32'
        ? ' (Install via `winget install --id Gyan.FFmpeg -e`, place in C:\\ffmpeg\\bin, or set FFMPEG_PATH / HYPERFRAMES_FFMPEG_PATH.)'
        : process.platform === 'darwin'
          ? ' (Install via `brew install ffmpeg` or set FFMPEG_PATH / HYPERFRAMES_FFMPEG_PATH.)'
          : ' (Install ffmpeg on PATH or set FFMPEG_PATH / HYPERFRAMES_FFMPEG_PATH.)'
      : ''
    return {
      engine: 'hyperframes',
      available: false,
      status: 'missing-tools',
      missingTools,
      missingDetails,
      doctorOk,
      pinnedVersion: HYPERFRAMES_PINNED_VERSION,
      ...(detectedVersion ? { detectedVersion, version: detectedVersion } : {}),
      versionCompatibility,
      executablePath: hfInvocation.program,
      resolutionSource: hfInvocation.source,
      summary: detailList.length
        ? `Missing tools: ${detailList.join(', ')}. Install prerequisites and click Recheck.${versionNote}${installHint}`
        : `HyperFrames doctor reported incomplete environment setup. Click Recheck after fixing prerequisites.${versionNote}`
    }
  }

  const summary =
    versionCompatibility === 'exact'
      ? `HyperFrames ${HYPERFRAMES_PINNED_VERSION} ready`
      : versionCompatibility === 'unverified'
        ? `HyperFrames ${detectedVersion} detected (unverified; pinned to ${HYPERFRAMES_PINNED_VERSION})`
        : `HyperFrames version unverified (expected ${HYPERFRAMES_PINNED_VERSION})`

  return {
    engine: 'hyperframes',
    available: versionCompatibility === 'exact',
    status: versionCompatibility === 'exact' ? 'ready' : 'error',
    missingTools: [],
    missingDetails: [],
    doctorOk: true,
    pinnedVersion: HYPERFRAMES_PINNED_VERSION,
    ...(detectedVersion ? { detectedVersion, version: detectedVersion } : {}),
    versionCompatibility,
    executablePath: hfInvocation.program,
    resolutionSource: hfInvocation.source,
    summary
  }
}

export async function resolveVerifiedHyperFramesInvocation(
  deps: VideoEngineProcessDeps,
  projectDir: string,
  allowProjectRuntime = true
): Promise<HyperFramesInvocation> {
  const invocation = await resolveHyperFramesInvocation(
    deps,
    allowProjectRuntime ? { projectDir } : {}
  )
  if (!invocation) {
    throw new Error('video_studio_engine_unavailable')
  }
  const version = await deps.runProcess({
    program: invocation.program,
    args: [...invocation.prefixArgs, '--version'],
    timeoutMs: 5000
  })
  if (
    version.code !== 0 ||
    parseHyperFramesVersionOutput(version.stdout) !== HYPERFRAMES_PINNED_VERSION
  ) {
    throw new Error('video_studio_hyperframes_version_unverified')
  }
  return invocation
}
