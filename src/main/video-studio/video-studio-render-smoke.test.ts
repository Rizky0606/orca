import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import * as z from 'zod'
import { afterEach, describe, expect, it, type TestContext } from 'vitest'
import { createHyperFramesEngineAdapter } from './engines/hyperframes-engine-adapter'
import { createHostVideoEngineDeps } from './engines/host-video-engine-deps'
import { computeRegionDiffFraction, readDecodedPng, sampleAverageRgb } from './png-pixel-inspector'
import {
  CONSISTENCY_FIXTURES_ROOT,
  captureHyperFramesSnapshots,
  checkRenderPrerequisites,
  resolveGoldenFramePath,
  runHyperFramesCli
} from './video-studio-snapshot-harness'

const tempDirs: string[] = []
let prerequisites: ReturnType<typeof checkRenderPrerequisites> | undefined

async function requireRenderPrerequisites(context: TestContext) {
  prerequisites ??= checkRenderPrerequisites()
  const { missing } = await prerequisites
  if (missing.length > 0) {
    const message = `[PREREQUISITE_MISSING] Video Studio render: ${missing.join(', ')}`
    if (process.env.ORCA_REQUIRE_RENDER_SMOKE === '1') {
      throw new Error(message)
    }
    process.stderr.write(`${message}\n`)
    context.skip()
  }
}

async function copyRenderFixture(fixture: string): Promise<string> {
  const workDir = await mkdtemp(join(tmpdir(), 'orca-render-fixture-'))
  tempDirs.push(workDir)
  const projectDir = join(workDir, 'project')
  await cp(join(CONSISTENCY_FIXTURES_ROOT, fixture), projectDir, {
    recursive: true,
    filter: (source) => basename(source) !== '.hyperframes'
  })
  return projectDir
}

afterEach(async () => {
  await Promise.all(
    tempDirs
      .splice(0)
      .map((dir) =>
        rm(dir, { recursive: true, force: true, maxRetries: 1, retryDelay: 50 }).catch(() => {})
      )
  )
})

describe('Video Studio Render Smoke, Seek & Causal Consistency Gate', () => {
  // Six CLI starts can exceed a minute while the Windows quality gate runs in parallel.
  it('validates smoke & full compositions with pinned HyperFrames 0.9.94 CLI', async (context) => {
    await requireRenderPrerequisites(context)

    for (const fixtureName of [
      'fixture-a-ac-explainer',
      'fixture-b-inflation-explainer',
      'fixture-c-product-showcase'
    ]) {
      const dir = await copyRenderFixture(fixtureName)
      const smokeLint = await runHyperFramesCli(['lint', '--json', '.'], join(dir, 'smoke'))
      expect(smokeLint.code).toBe(0)
      const fullLint = await runHyperFramesCli(['lint', '--json', '.'], dir)
      expect(fullLint.code).toBe(0)
    }
  }, 150_000)

  // End-to-end Chrome check, 4 headless snapshot batches, and optional MP4 encode require >60s.
  it('proves 1080x1920 Chrome check, non-congruent #fan pixels, seek determinism, golden match, and Style & Asset causal changes', async (context) => {
    await requireRenderPrerequisites(context)

    const workDir = await mkdtemp(join(tmpdir(), 'orca-render-smoke-'))
    tempDirs.push(workDir)
    const workA = join(workDir, 'fixture-a')
    await cp(join(CONSISTENCY_FIXTURES_ROOT, 'fixture-a-ac-explainer'), workA, { recursive: true })

    // 1. Live HyperFrames 0.9.94 Chrome check
    const deps = createHostVideoEngineDeps()
    const adapter = createHyperFramesEngineAdapter()
    const check = await adapter.checkProject(workA, deps)
    expect(check.passed).toBe(true)
    expect(check.status).toBe('passed')
    expect(check.browserSkipped).toBe(false)

    // 2. Non-congruent #fan angles (0.5s, 4.2s, 7.9s) + Deterministic Seek + Golden Match
    const snapDirA = join(workDir, 'snap-a')
    const framesA = await captureHyperFramesSnapshots({
      projectDir: workA,
      outputDir: snapDirA,
      atTimes: [0.5, 4.2, 7.9]
    })
    expect(framesA).toHaveLength(3)

    const [png05, png42, png79] = await Promise.all(framesA.map((p) => readDecodedPng(p)))
    expect(png05!.width).toBe(1080)
    expect(png05!.height).toBe(1920)

    const fanRect = { x: 390, y: 1210, width: 300, height: 300 }
    expect(computeRegionDiffFraction(png05!, png42!, fanRect)).toBeGreaterThan(0.05)
    expect(computeRegionDiffFraction(png42!, png79!, fanRect)).toBeGreaterThan(0.05)
    expect(computeRegionDiffFraction(png05!, png79!, fanRect)).toBeGreaterThan(0.05)

    // Isolated seek at t=4.2s matches both sequential run and committed golden frame
    const seekOnlyDir = join(workDir, 'snap-seek-42')
    const [seekPath] = await captureHyperFramesSnapshots({
      projectDir: workA,
      outputDir: seekOnlyDir,
      atTimes: [4.2]
    })
    const seekPng = await readDecodedPng(seekPath!)
    expect(computeRegionDiffFraction(png42!, seekPng, fanRect)).toBeLessThan(0.005)
    expect(
      computeRegionDiffFraction(png42!, seekPng, { x: 0, y: 0, width: 1080, height: 1920 })
    ).toBeLessThan(0.025)

    const goldenPng = await readDecodedPng(resolveGoldenFramePath('fixture-a-at-4.2s.png'))
    expect(computeRegionDiffFraction(seekPng, goldenPng, fanRect)).toBeLessThan(0.005)
    expect(
      computeRegionDiffFraction(seekPng, goldenPng, { x: 0, y: 0, width: 1080, height: 1920 })
    ).toBeLessThan(0.025)

    // 3. Causal Style Profile Proof (mutate ONLY styles/style-profile.json -> teal editorial colors)
    const styleMutated = join(workDir, 'fixture-style-mutated')
    await cp(join(CONSISTENCY_FIXTURES_ROOT, 'fixture-a-ac-explainer'), styleMutated, {
      recursive: true
    })
    const StyleJsonSchema = z
      .object({
        visual: z
          .object({
            palette: z.object({ background: z.string(), accentPrimary: z.string() }).passthrough()
          })
          .passthrough()
      })
      .passthrough()
    const rawStyle = StyleJsonSchema.parse(
      JSON.parse(await readFile(join(styleMutated, 'styles', 'style-profile.json'), 'utf8'))
    )
    rawStyle.visual.palette.background = '#E2F8F3'
    rawStyle.visual.palette.accentPrimary = '#0F766E'
    await writeFile(
      join(styleMutated, 'styles', 'style-profile.json'),
      JSON.stringify(rawStyle, null, 2),
      'utf8'
    )
    const [styleShot] = await captureHyperFramesSnapshots({
      projectDir: styleMutated,
      outputDir: join(workDir, 'snap-style'),
      atTimes: [0.5]
    })
    const stylePng = await readDecodedPng(styleShot!)
    const origHeader = sampleAverageRgb(png05!, { x: 200, y: 12, width: 680, height: 36 })
    const tealHeader = sampleAverageRgb(stylePng, { x: 200, y: 12, width: 680, height: 36 })
    expect(origHeader.b - origHeader.r).toBeGreaterThan(120)
    expect(tealHeader.g - tealHeader.r).toBeGreaterThan(70)
    expect(
      computeRegionDiffFraction(png05!, stylePng, { x: 40, y: 250, width: 200, height: 150 })
    ).toBeGreaterThan(0.9)

    // 4. Causal Asset State Proof (mutate ONLY assets/asset-registry.json defaultState closed -> cutaway)
    const assetMutated = join(workDir, 'fixture-asset-mutated')
    await cp(join(CONSISTENCY_FIXTURES_ROOT, 'fixture-a-ac-explainer'), assetMutated, {
      recursive: true
    })
    const AssetJsonSchema = z
      .object({
        assets: z.array(z.object({ id: z.string(), defaultState: z.string() }).passthrough())
      })
      .passthrough()
    const rawReg = AssetJsonSchema.parse(
      JSON.parse(await readFile(join(assetMutated, 'assets', 'asset-registry.json'), 'utf8'))
    )
    rawReg.assets[0]!.defaultState = 'cutaway'
    await writeFile(
      join(assetMutated, 'assets', 'asset-registry.json'),
      JSON.stringify(rawReg, null, 2),
      'utf8'
    )
    const [assetShot] = await captureHyperFramesSnapshots({
      projectDir: assetMutated,
      outputDir: join(workDir, 'snap-asset'),
      atTimes: [0.5]
    })
    const assetPng = await readDecodedPng(assetShot!)
    const closedBoxDiff = computeRegionDiffFraction(png05!, assetPng, {
      x: 180,
      y: 420,
      width: 720,
      height: 520
    })
    expect(closedBoxDiff).toBeGreaterThan(0.08)
  }, 180_000)

  it.for([
    ['fixture-a-ac-explainer', 'a', 9, [0.5, 4.2, 7.9]],
    ['fixture-b-inflation-explainer', 'b', 8, [1, 5]],
    ['fixture-c-product-showcase', 'c', 8, [1, 5]]
  ] as const)(
    'renders and verifies %s',
    { timeout: 480_000 },
    async ([fixture, goldenId, duration, times], context) => {
      await requireRenderPrerequisites(context)

      const projectDir = await copyRenderFixture(fixture)
      const workDir = join(projectDir, '..')
      const frames = await captureHyperFramesSnapshots({
        projectDir,
        outputDir: join(workDir, 'frames'),
        atTimes: times
      })
      expect(frames).toHaveLength(times.length)
      for (const [index, time] of times.entries()) {
        const actual = await readDecodedPng(frames[index]!)
        const golden = await readDecodedPng(
          resolveGoldenFramePath(`fixture-${goldenId}-at-${time}s.png`)
        )
        expect(
          computeRegionDiffFraction(actual, golden, { x: 0, y: 0, width: 1080, height: 1920 })
        ).toBeLessThan(0.025)
      }

      const deps = createHostVideoEngineDeps()
      const ffprobePath = await deps.resolveCommand('ffprobe')
      expect(ffprobePath).toBeTruthy()
      const ProbeStreamsSchema = z.object({
        format: z.object({ duration: z.string() }),
        streams: z
          .array(
            z
              .object({
                codec_type: z.string().optional(),
                width: z.number().optional(),
                height: z.number().optional(),
                r_frame_rate: z.string().optional()
              })
              .passthrough()
          )
          .optional()
      })
      for (const [variant, seconds] of [
        ['smoke', 2],
        ['full', duration]
      ] as const) {
        const output = join(workDir, `${variant}.mp4`)
        const result = await runHyperFramesCli(
          ['render', '--quality=draft', '--fps=30', '--workers=1', '--output', output],
          variant === 'smoke' ? join(projectDir, 'smoke') : projectDir,
          240_000
        )
        expect(result.code, result.stderr || result.stdout).toBe(0)
        const probe = await deps.runProcess({
          program: ffprobePath!,
          args: ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', output]
        })
        expect(probe.code).toBe(0)
        const media = ProbeStreamsSchema.parse(JSON.parse(probe.stdout))
        expect(media.streams?.find((stream) => stream.codec_type === 'video')).toMatchObject({
          width: 1080,
          height: 1920,
          r_frame_rate: '30/1'
        })
        expect(Number(media.format.duration)).toBeCloseTo(seconds, 1)
      }
    }
  )
})
