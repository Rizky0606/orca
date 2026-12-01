import {
  access,
  constants,
  copyFile,
  mkdtemp,
  readFile,
  rm,
  stat,
  symlink,
  writeFile
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { canonicalRealpath, resolveContainedPath } from '../video-studio-path-containment'
import { parseNodeMajor } from './hyperframes-doctor-parser'
import { buildRemotionSceneComposition, REMOTION_SCENE_ID } from './remotion-scene-composition'
import type { Motion3dCameraMove } from '../generation/motion3d-plan'
import type {
  HyperFramesEnvironmentReport,
  VideoEngineProcessDeps,
  VideoRenderProgressUpdate
} from './video-render-engine'

const REMOTION_VERSION = '4.0.548'
const UNAVAILABLE = 'video_studio_remotion_unavailable'
const INVALID_OUTPUT = 'video_studio_invalid_render_file'

async function hasPackage(path: string, name: string, version?: string): Promise<boolean> {
  try {
    const manifest = JSON.parse(await readFile(join(path, name, 'package.json'), 'utf8'))
    return manifest.name === name && (version === undefined || manifest.version === version)
  } catch {
    return false
  }
}

async function resolveRuntime(deps: VideoEngineProcessDeps, signal?: AbortSignal) {
  const runtime = process.env.ORCA_REMOTION_RUNTIME?.trim() ?? ''
  const chrome = process.env.ORCA_REMOTION_CHROME?.trim() ?? ''
  if (!isAbsolute(runtime) || !isAbsolute(chrome)) {
    throw new Error('Set ORCA_REMOTION_RUNTIME and ORCA_REMOTION_CHROME to absolute host paths.')
  }

  await deps.hydrateShellPath(false)
  const modules = join(runtime, 'node_modules')
  const cli = join(modules, '@remotion', 'cli', 'remotion-cli.js')
  const [cliInstalled, remotionInstalled, reactInstalled, reactDomInstalled, filesReadable, node] =
    await Promise.all([
      hasPackage(modules, '@remotion/cli', REMOTION_VERSION),
      hasPackage(modules, 'remotion', REMOTION_VERSION),
      hasPackage(modules, 'react'),
      hasPackage(modules, 'react-dom'),
      Promise.all([stat(cli), stat(chrome), access(chrome, constants.X_OK)])
        .then(([cliFile, chromeFile]) => cliFile.isFile() && chromeFile.isFile())
        .catch(() => false),
      deps.resolveCommand('node')
    ])
  if (
    !cliInstalled ||
    !remotionInstalled ||
    !reactInstalled ||
    !reactDomInstalled ||
    !filesReadable
  ) {
    throw new Error(
      `Install @remotion/cli@${REMOTION_VERSION}, remotion@${REMOTION_VERSION}, react and react-dom in ORCA_REMOTION_RUNTIME and point ORCA_REMOTION_CHROME to a Chrome executable.`
    )
  }
  const version =
    node &&
    (await deps.runProcess({ program: node, args: ['--version'], timeoutMs: 5_000, signal }))
  if (!node || !version || version.code !== 0 || (parseNodeMajor(version.stdout) ?? 0) < 22) {
    throw new Error('Install Node.js 22 or newer on the Video Studio host.')
  }
  return { node, modules, cli, chrome }
}

export async function probeRemotionSceneRuntime(
  deps: VideoEngineProcessDeps
): Promise<HyperFramesEnvironmentReport> {
  try {
    await resolveRuntime(deps)
    return {
      engine: 'remotion',
      available: true,
      status: 'ready',
      missingTools: [],
      doctorOk: true,
      version: REMOTION_VERSION,
      summary: `Remotion ${REMOTION_VERSION} is configured for hybrid scene rendering.`
    }
  } catch (error) {
    return {
      engine: 'remotion',
      available: false,
      status: 'missing-tools',
      missingTools: [],
      doctorOk: false,
      summary: error instanceof Error ? error.message : UNAVAILABLE
    }
  }
}

type RemotionSceneRequest = {
  outputDir: string
  fileName: string
  width: number
  height: number
  fps: number
  durationFrames: number
  cameraMove?: Motion3dCameraMove
  deps: VideoEngineProcessDeps
  signal?: AbortSignal
  onProgress?: (update: VideoRenderProgressUpdate) => void
}

export async function renderRemotionScene({
  outputDir,
  fileName,
  width,
  height,
  fps,
  durationFrames,
  cameraMove,
  deps,
  signal,
  onProgress
}: RemotionSceneRequest): Promise<void> {
  if (signal?.aborted) {
    throw new Error('video_studio_render_cancelled')
  }
  if (!isAbsolute(outputDir) || !/^[a-z0-9][a-z0-9_-]{0,63}\.mp4$/i.test(fileName)) {
    throw new Error(INVALID_OUTPUT)
  }
  if (
    [width, height].some((dimension) => dimension < 2 || dimension > 8192 || dimension % 2 !== 0) ||
    !Number.isInteger(fps) ||
    fps < 12 ||
    fps > 120 ||
    !Number.isInteger(durationFrames) ||
    durationFrames < 1 ||
    durationFrames > 3600 * fps
  ) {
    throw new Error('video_studio_remotion_invalid_scene')
  }

  const staging = await canonicalRealpath(outputDir)
  const destination = join(staging, fileName)
  const runtime = await resolveRuntime(deps, signal).catch((error: unknown) => {
    if (signal?.aborted) {
      throw new Error('video_studio_render_cancelled')
    }
    throw new Error(`${UNAVAILABLE}: ${error instanceof Error ? error.message : 'Missing runtime'}`)
  })
  // The CLI runs outside the project so it cannot load project config, code, or environment files.
  const cwd = await mkdtemp(join(await canonicalRealpath(tmpdir()), 'orca-remotion-'))
  try {
    const entry = 'scene.jsx'
    const output = join(cwd, 'scene.mp4')
    await writeFile(join(cwd, 'package.json'), '{"name":"orca-remotion-scene","private":true}')
    await writeFile(
      join(cwd, entry),
      buildRemotionSceneComposition({ width, height, fps, durationFrames, cameraMove })
    )
    await symlink(await canonicalRealpath(runtime.modules), join(cwd, 'node_modules'), 'junction')
    const result = await deps.runProcessStreaming({
      program: runtime.node,
      args: [
        runtime.cli,
        'render',
        entry,
        REMOTION_SCENE_ID,
        output,
        '--codec=h264',
        '--pixel-format=yuv420p',
        '--muted',
        '--concurrency=1',
        '--bundle-cache=false',
        `--browser-executable=${runtime.chrome}`
      ],
      cwd,
      timeoutMs: 3_600_000,
      signal,
      onOutputLine: (logLine) => onProgress?.({ logLine })
    })
    if (signal?.aborted) {
      throw new Error('video_studio_render_cancelled')
    }
    if (result.code !== 0) {
      const detail = result.timedOut
        ? 'Remotion scene render timed out.'
        : (result.stderr || result.stdout).trim().slice(-1_000)
      throw new Error(
        `video_studio_render_failed: ${detail || `Remotion exited with ${result.code}`}`
      )
    }
    const info = await deps.statFile(output)
    if (!info || info.size <= 0) {
      throw new Error('video_studio_render_empty_output')
    }
    if ((await resolveContainedPath(staging, fileName, INVALID_OUTPUT)) !== destination) {
      throw new Error(INVALID_OUTPUT)
    }
    if (signal?.aborted) {
      throw new Error('video_studio_render_cancelled')
    }
    await copyFile(output, destination, constants.COPYFILE_EXCL)
  } finally {
    await rm(cwd, { recursive: true, force: true, maxRetries: 3 })
  }
}
