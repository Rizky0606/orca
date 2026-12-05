import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
  VideoStudioProjectMetricsSummarySchema,
  type VideoStudioProjectMetricsSummary
} from '../../../shared/video-studio/video-studio-generation-contract'
import { readAudioMixManifest } from './motion3d-audio-mastering'
import { qaFindingsLogPath } from './creative-qa-findings-log'
import { readScriptScoreFromCheckpoints, readStageManifest } from './motion3d-stage-checkpoints'

async function readJsonLines(filePath: string): Promise<Record<string, unknown>[]> {
  const raw = await readFile(filePath, 'utf8').catch(() => null)
  if (!raw) {
    return []
  }
  const records: Record<string, unknown>[] = []
  for (const line of raw.split(/\r?\n/)) {
    if (!line.trim()) {
      continue
    }
    try {
      const parsed = JSON.parse(line) as unknown
      if (typeof parsed === 'object' && parsed !== null) {
        records.push(parsed as Record<string, unknown>)
      }
    } catch {
      continue
    }
  }
  return records
}

export async function summarizeVideoProjectMetrics(
  projectDir: string
): Promise<VideoStudioProjectMetricsSummary | undefined> {
  const [manifest, scriptScore, llmLines, qaLines, audioMix] = await Promise.all([
    readStageManifest(projectDir),
    readScriptScoreFromCheckpoints(projectDir),
    readJsonLines(join(projectDir, 'metrics', 'llm-calls.jsonl')),
    readJsonLines(qaFindingsLogPath(projectDir)),
    readAudioMixManifest(projectDir)
  ])

  if (!manifest && !llmLines.length && !qaLines.length && !audioMix) {
    return undefined
  }

  let totalStageDurationMs = 0
  const stageDurationsMs: Record<string, number> = {}
  if (manifest) {
    for (const [stage, entry] of Object.entries(manifest.stages)) {
      if (entry.durationMs !== undefined) {
        stageDurationsMs[stage] = entry.durationMs
        totalStageDurationMs += entry.durationMs
      }
    }
  }

  let llmCalls = 0
  let llmRetries = 0
  let llmInputTokens = 0
  let llmOutputTokens = 0
  for (const entry of llmLines) {
    llmCalls += 1
    if (entry.outcome === 'retry') {
      llmRetries += 1
    }
    if (typeof entry.inputTokens === 'number') {
      llmInputTokens += entry.inputTokens
    }
    if (typeof entry.outputTokens === 'number') {
      llmOutputTokens += entry.outputTokens
    }
  }

  let ttsRequests = 0
  let ttsCacheHits = 0
  const ttsProviders = new Set<string>()
  const narrationEntry = manifest?.stages.generate_narration
  if (narrationEntry) {
    const rawNarration = await readFile(
      join(projectDir, 'stages', narrationEntry.file),
      'utf8'
    ).catch(() => null)
    if (rawNarration) {
      try {
        const envelope = JSON.parse(rawNarration) as {
          data?: { narrationProvider?: string; narrationCached?: boolean }[]
        }
        for (const shot of envelope.data ?? []) {
          ttsRequests += 1
          if (shot.narrationCached) {
            ttsCacheHits += 1
          }
          if (shot.narrationProvider) {
            ttsProviders.add(shot.narrationProvider)
          }
        }
      } catch {
        // Ignore malformed narration checkpoint.
      }
    }
  }

  const latestQa = qaLines.at(-1)
  const qaScore = typeof latestQa?.qaScore === 'number' ? latestQa.qaScore : undefined
  const qaRounds = qaLines.length

  const summary = VideoStudioProjectMetricsSummarySchema.safeParse({
    totalStageDurationMs,
    stageDurationsMs,
    llmCalls,
    llmRetries,
    llmInputTokens,
    llmOutputTokens,
    ttsRequests,
    ttsCacheHits,
    ttsProvidersUsed: [...ttsProviders],
    ...(scriptScore ? { scriptScore: scriptScore.average } : {}),
    ...(qaScore !== undefined ? { qaScore } : {}),
    qaRounds,
    ...(audioMix?.loudness ? { loudnessLufs: audioMix.loudness.integratedLufs } : {})
  })
  return summary.success ? summary.data : undefined
}

export async function writeVideoProjectMetricsSummary(
  projectDir: string
): Promise<VideoStudioProjectMetricsSummary | undefined> {
  const summary = await summarizeVideoProjectMetrics(projectDir)
  if (!summary) {
    return undefined
  }
  await mkdir(join(projectDir, 'metrics'), { recursive: true })
  await writeFile(
    join(projectDir, 'metrics', 'video-metrics.json'),
    `${JSON.stringify(summary, null, 2)}\n`,
    'utf8'
  )
  return summary
}
