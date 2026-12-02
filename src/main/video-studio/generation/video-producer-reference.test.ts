import { mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import type { VideoEngineProcessDeps, VideoProcessResult } from '../engines/video-render-engine'
import { analyzeVideoProducerReferences } from './video-producer-reference'

function processOutput(stdout: string): VideoProcessResult {
  return { code: 0, signal: null, stdout, stderr: '', timedOut: false }
}

function dependencies(probe: string, scan = ''): VideoEngineProcessDeps {
  return {
    hydrateShellPath: vi.fn(),
    resolveCommand: async (program) => program,
    allocateLoopbackPort: vi.fn(),
    runProcess: async ({ program }) => processOutput(program === 'ffprobe' ? probe : scan),
    runProcessStreaming: vi.fn(),
    spawnPreviewStream: vi.fn(),
    statFile: vi.fn(),
    removeFile: vi.fn()
  }
}

it('rejects nonlocal paths rather than accepting them as desktop reference videos', async () => {
  const signal = new AbortController().signal
  for (const path of ['relative.mp4', '//server/share/ref.mp4', '\\\\?\\C:\\ref.mp4']) {
    await expect(analyzeVideoProducerReferences([path], dependencies(''), signal)).rejects.toThrow(
      'video_studio_reference_invalid_file'
    )
  }
})

it('returns measured pacing without source names or unbounded timestamps, and rejects unsafe dimensions', async () => {
  const directory = await mkdtemp(join(await realpath(tmpdir()), 'orca-video-producer-reference-'))
  try {
    const path = join(directory, 'private-name.mp4')
    await writeFile(path, 'fixture input for mocked FFmpeg')
    const signal = new AbortController().signal
    const probe = JSON.stringify({
      streams: [{ width: 1920, height: 1080, avg_frame_rate: '30000/1001', duration: '270' }]
    })
    const scan =
      'lavfi.scd.time=0\nlavfi.scd.time=1.125\nlavfi.scd.time=143.125\nlavfi.scd.time=180.125\n'
    await expect(
      analyzeVideoProducerReferences([path], dependencies(probe, scan), signal)
    ).resolves.toEqual([
      {
        referenceIndex: 1,
        width: 1920,
        height: 1080,
        fps: 29.97,
        durationSeconds: 270,
        analyzedSeconds: 180,
        cutCandidatesSeconds: [1.125, 143.125]
      }
    ])
    const rapidCuts = Array.from({ length: 100 }, (_, i) => `lavfi.scd.time=${i + 40}`).join('\n')
    const [dense] = await analyzeVideoProducerReferences(
      [path],
      dependencies(probe, rapidCuts),
      signal
    )
    expect(dense?.cutCandidatesSeconds).toHaveLength(64)
    expect(dense?.cutCandidatesSeconds[0]).toBe(40)
    expect(dense?.cutCandidatesSeconds.at(-1)).toBe(139)
    await expect(
      analyzeVideoProducerReferences([path], dependencies(probe.replace('1920', '99999')), signal)
    ).rejects.toThrow('video_studio_reference_invalid_metadata')
    const link = join(directory, 'alias')
    await symlink(directory, link, process.platform === 'win32' ? 'junction' : 'dir')
    await expect(
      analyzeVideoProducerReferences([join(link, 'private-name.mp4')], dependencies(probe), signal)
    ).rejects.toThrow('video_studio_reference_invalid_file')
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})
