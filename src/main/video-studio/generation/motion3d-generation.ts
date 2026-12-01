import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { readFetchResponseBytesWithinLimit } from '../../../shared/network/fetch-response-body'
import type { VideoStudioProject } from '../../../shared/video-studio/video-studio-project'
import type { VideoStudioGeneration } from '../../../shared/video-studio/video-studio-generation-contract'
import { getMainHttpClient } from '../../network/http-client'
import type {
  VideoEngineProcessDeps,
  VideoRenderEngineAdapter
} from '../engines/video-render-engine'
import { scaffoldHyperFramesComposition } from '../video-studio-hyperframes-template'
import { GSAP_CDN_URL } from '../video-studio-html-templates'
import type { VideoStudioLockCoordinator } from '../video-studio-locks'
import { probeStoryboardAudioDuration } from '../video-studio-storyboard-narration'
import type { VideoStudioTransactionCoordinator } from '../video-studio-transactions'
import type { VideoStudioTrustStore } from '../video-studio-trust-store'
import type { Motion3dShot } from './motion3d-composition'
import { researchMotion3dIdea, writeMotion3dResearch } from './motion3d-idea-research'
import { motion3dModelFromHost, requestMotion3dPlan, type Motion3dPlan } from './motion3d-plan'
import { writeMotion3dProductionComposition } from './motion3d-production-composition'
import {
  checkStagedMotion3dComposition,
  inspectEmptyMotion3dProject,
  installStagedMotion3dProject,
  stageMotion3dResearchDraft
} from './motion3d-project-staging'
import { inspectMotion3dResearchDraft } from './motion3d-research-draft'

export type Motion3dGenerationStage =
  | 'generate_research'
  | 'generate_idea'
  | 'generate_narration'
  | 'generate_composition'
  | 'generate_check'

const threeBase = 'https://cdn.jsdelivr.net/npm/three@0.181.2'
const runtimeFiles = [
  [
    'three.module.min.js',
    `${threeBase}/build/three.module.min.js`,
    '979c1ae4b0579c9901eacf797602c0b46df129d87102c6443d14be4a1f790b70'
  ],
  [
    'three.core.min.js',
    `${threeBase}/build/three.core.min.js`,
    '295a28f4a9786dd24a2a357a4ce90921eb041127e53a508335b9a0556c1e0875'
  ],
  [
    'three-LICENSE.txt',
    `${threeBase}/LICENSE`,
    'bfe119ea4fd413f5f7ca3fcd63adb0c4a073ed39daa2fe7d3e6b769e21272601'
  ],
  ['gsap.min.js', GSAP_CDN_URL, 'c174bfce53a729418d57a8ad8625e7247c793a22fef8e2851e3cfa3de9cd8280']
] as const

async function writeMotionRuntime(projectDir: string, signal: AbortSignal): Promise<void> {
  const vendor = join(projectDir, 'assets', 'vendor')
  await mkdir(vendor)
  const downloadSignal = AbortSignal.any([signal, AbortSignal.timeout(30_000)])
  for (const [name, url, expectedHash] of runtimeFiles) {
    const response = await getMainHttpClient().fetch(url, {
      credentials: 'omit',
      redirect: 'error',
      signal: downloadSignal
    })
    if (!response.ok) {
      await response.body?.cancel()
      throw new Error('Cannot load the motion runtime')
    }
    const bytes = await readFetchResponseBytesWithinLimit(response, 512 * 1024)
    if (createHash('sha256').update(bytes).digest('hex') !== expectedHash) {
      throw new Error('The motion runtime did not match the pinned checksum')
    }
    await writeFile(join(vendor, name), bytes)
  }
}

async function generateNarration(params: {
  directory: string
  plan: Motion3dPlan
  fps: number
  program: string
  ffmpeg: string
  deps: VideoEngineProcessDeps
  signal: AbortSignal
}) {
  const { directory, plan, fps, program, ffmpeg, deps, signal } = params
  const input = join(directory, 'narration.txt')
  const shots: Motion3dShot[] = []
  for (const [index, shot] of plan.shots.entries()) {
    signal.throwIfAborted()
    const audio = `assets/audio/scene-${index + 1}.mp3`
    await writeFile(input, shot.narration, 'utf8')
    const result = await deps.runProcess({
      program,
      args: [
        '--voice',
        plan.language === 'id' ? 'id-ID-GadisNeural' : 'en-US-AriaNeural',
        '--file',
        input,
        '--write-media',
        join(directory, audio)
      ],
      timeoutMs: 60_000,
      signal
    })
    if (result.code !== 0 || result.timedOut) {
      throw new Error('video_studio_auto_3d_voice_failed')
    }
    const fullDuration = await probeStoryboardAudioDuration(directory, audio, deps)
    const scan = await deps.runProcess({
      program: ffmpeg,
      args: [
        '-nostdin',
        '-hide_banner',
        '-protocol_whitelist',
        'file',
        '-f',
        'mp3',
        '-i',
        join(directory, audio),
        '-af',
        'silencedetect=n=-50dB:d=0.3',
        '-f',
        'null',
        '-'
      ],
      timeoutMs: 10_000,
      signal
    })
    const tail = [
      ...scan.stderr.matchAll(/silence_start: ([\d.]+)\r?\n[^\r\n]*silence_end: ([\d.]+)/g)
    ].at(-1)
    const tailStart = Number(tail?.[1])
    const tailEnd = Number(tail?.[2])
    const audioSeconds =
      scan.code === 0 && tailStart > 0.3 && Math.abs(tailEnd - fullDuration) < 0.12
        ? Math.min(fullDuration, tailStart + 0.15)
        : fullDuration
    shots.push({
      ...shot,
      audioSeconds,
      audioExtension: 'mp3' as const,
      durationSeconds: Math.ceil((audioSeconds + 0.3) * fps) / fps
    })
  }
  await rm(input)
  return shots
}

export async function prepareMotion3dProject(params: {
  project: VideoStudioProject
  projectDir: string
  adapter: VideoRenderEngineAdapter
  deps: VideoEngineProcessDeps
  trustStore: VideoStudioTrustStore
  locks: VideoStudioLockCoordinator
  tx: VideoStudioTransactionCoordinator
  signal: AbortSignal
  generation?: VideoStudioGeneration
  stage: (step: Motion3dGenerationStage) => void
}) {
  const { projectDir, adapter, deps, trustStore, locks, tx, signal, stage } = params
  const empty = await inspectEmptyMotion3dProject(projectDir)
  const research = empty
    ? null
    : await inspectMotion3dResearchDraft(projectDir, params.project, trustStore).catch(() => null)
  if (!empty && !research) {
    throw new Error('video_studio_auto_3d_existing_files')
  }
  if (!empty && params.generation?.idea) {
    throw new Error('video_studio_auto_3d_existing_files')
  }
  const model = motion3dModelFromHost(params.generation?.modelId)
  await deps.hydrateShellPath(false)
  const voice = await deps.resolveCommand('edge-tts')
  const ffmpeg = await deps.resolveCommand('ffmpeg')
  if (!voice || !ffmpeg || !(await deps.resolveCommand('ffprobe'))) {
    throw new Error('video_studio_auto_3d_voice_missing')
  }
  await mkdir(dirname(projectDir), { recursive: true })
  const staged = await mkdtemp(join(dirname(projectDir), '.motion3d-'))
  try {
    const idea = params.generation?.idea
    const newResearch = idea
      ? await researchMotion3dIdea(params.project.id, idea, model, signal)
      : undefined
    stage('generate_idea')
    const plan = await requestMotion3dPlan(
      model,
      params.project,
      signal,
      newResearch ?? research?.context
    )
    stage('generate_narration')
    await mkdir(join(staged, 'assets', 'audio'), { recursive: true })
    const shots = await generateNarration({
      directory: staged,
      plan,
      fps: params.project.fps,
      program: voice,
      ffmpeg,
      deps,
      signal
    }).catch((error: unknown) => {
      throw new Error('video_studio_auto_3d_voice_failed', { cause: error })
    })
    const shotTotal = shots.reduce((sum, shot) => sum + shot.durationSeconds, 0)
    const durationSeconds = Math.ceil(shotTotal - 0.00001)
    if (durationSeconds < 5 || durationSeconds > 120) {
      throw new Error('video_studio_auto_3d_plan_invalid')
    }
    const project: VideoStudioProject = {
      ...params.project,
      durationSeconds,
      workflowStage: 'production'
    }
    shots[0].durationSeconds += durationSeconds - shotTotal
    stage('generate_composition')
    await scaffoldHyperFramesComposition(staged, project)
    await (research
      ? stageMotion3dResearchDraft(staged, research)
      : writeFile(
          join(staged, 'BRIEF.md'),
          `# ${plan.title}\n\n${newResearch?.brief ?? plan.idea}\n\nModel: ${model.id}\n`
        ))
    if (newResearch) {
      await writeMotion3dResearch(staged, newResearch)
    }
    await writeMotionRuntime(staged, signal).catch((error: unknown) => {
      throw new Error('video_studio_auto_3d_asset_failed', { cause: error })
    })
    const compositionFiles = await writeMotion3dProductionComposition({
      project,
      shots,
      language: plan.language,
      idea: plan.idea,
      preset: research?.openMotionPreset,
      staged,
      deps,
      signal
    })
    stage('generate_check')
    const verified = await checkStagedMotion3dComposition({
      staged,
      adapter,
      deps,
      signal,
      research
    })
    await installStagedMotion3dProject({
      staged,
      projectDir,
      project: params.project,
      research,
      trustStore,
      locks,
      tx,
      signal,
      generatedFiles: [
        'project.json',
        ...runtimeFiles.map(([name]) => `assets/vendor/${name}`),
        ...compositionFiles
      ]
    })
    return { project, ...verified }
  } finally {
    await rm(staged, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 })
  }
}
