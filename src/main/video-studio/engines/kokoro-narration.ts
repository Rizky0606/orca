import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type { VoiceProfile } from '../../../shared/video-studio/video-studio-voice-profile'
import { MAX_IMPORT_STATE_BYTES } from '../assets/asset-path-containment'
import { getNarrationDuration } from '../video-studio-storyboard-narration'
import { resolveVerifiedHyperFramesInvocation } from './hyperframes-environment-probe'
import type { VideoEngineProcessDeps } from './video-render-engine'

export async function synthesizeKokoroNarration(
  deps: VideoEngineProcessDeps,
  scene: { text: string; duration: number },
  profile: VoiceProfile
): Promise<Buffer> {
  await deps.hydrateShellPath(false)
  const scratch = await mkdtemp(join(tmpdir(), 'orca-kokoro-'))
  try {
    const { program, prefixArgs } = await resolveVerifiedHyperFramesInvocation(deps, scratch, false)
    const input = join(scratch, 'narration.txt')
    const outputDir = join(scratch, 'assets', 'audio')
    const output = join(outputDir, 'narration.wav')
    await mkdir(outputDir, { recursive: true })
    await writeFile(input, scene.text, 'utf8')
    const result = await deps.runProcess({
      program,
      args: [
        ...prefixArgs,
        'tts',
        '--text-file',
        input,
        '--voice',
        profile.voice,
        '--speed',
        String(profile.speed),
        '--output',
        output,
        '--json'
      ],
      cwd: dirname(scratch),
      timeoutMs: 180_000
    })
    if (result.code !== 0 || result.timedOut) {
      const missing = /Python 3 is required|package is not installed/i.test(
        `${result.stderr}\n${result.stdout}`
      )
      throw new Error(missing ? 'video_studio_tts_dependencies_missing' : 'video_studio_tts_failed')
    }
    const info = await stat(output).catch(() => null)
    if (!info?.isFile() || info.size < 44 || info.size > MAX_IMPORT_STATE_BYTES) {
      throw new Error('video_studio_tts_failed')
    }
    await getNarrationDuration(scratch, 'assets/audio/narration.wav', scene.duration, deps)
    return await readFile(output)
  } finally {
    await rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }
}
