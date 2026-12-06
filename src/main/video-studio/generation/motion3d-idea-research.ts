import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import * as z from 'zod'
import type { GeneralChatSource } from '../../../shared/general-chat/general-chat-research-contract'
import type { VideoStudioGeneration } from '../../../shared/video-studio/video-studio-generation-contract'
import { mapResearchSources } from '../../general-chat/research/general-chat-video-handoff-seeds'
import { syncResearchNotesMarkdown } from '../documents/video-studio-markdown-sync'
import {
  buildClaimLedger,
  enrichResearchSourcesWithQuality,
  writeClaimLedger
} from './motion3d-claim-ledger'
import {
  expandDeepResearchSequentially,
  runSequentialSourceQuery,
  type SequentialSearchState
} from './motion3d-deep-research'
import type { Motion3dResearchContext } from './motion3d-research-draft'
import {
  getDefaultMotion3dSearchRunner,
  type ResearchSearchRunner
} from './motion3d-web-search-adapter'
import { discoverAndScoreTopics, writeTopicSelectionArtifact } from './story-engine/topic-discovery'
import {
  appendTopicHistory,
  loadChannelThemes,
  loadTopicHistory,
  resolveTopicHistoryPath
} from './story-engine/topic-history'
import { enqueueUnusedPassingTopics, resolveTopicQueuePath } from './story-engine/topic-queue'
import { requestValidatedProducerJson, type VideoProducerRequest } from './video-producer-planning'

export type { ResearchSearchRunner }

const AlternativeQueriesSchema = z.strictObject({
  queries: z.array(z.string().trim().min(1).max(240)).min(1).max(2)
})

async function searchWithAlternativeQueries(params: {
  runner: ResearchSearchRunner
  state: SequentialSearchState
  projectId: string
  topic: { title: string; angle: string; query: string }
  request: VideoProducerRequest
  usePublicFallbacks: boolean
  onLog?: (line: string) => void
  signal: AbortSignal
}): Promise<{ sources: GeneralChatSource[]; queryUsed: string; providerLabel: string }> {
  const { runner, state, projectId, topic, request, usePublicFallbacks, onLog, signal } = params
  const first = await runSequentialSourceQuery({
    runner,
    state,
    projectId,
    query: topic.query,
    maxResults: 4,
    fetchTopPages: 2,
    usePublicFallbacks,
    signal
  })
  if (first.sources.length > 0) {
    return { sources: first.sources, queryUsed: topic.query, providerLabel: first.providerLabel }
  }
  let alternatives: string[] = []
  try {
    const altResult = await requestValidatedProducerJson({
      request,
      role: 'research',
      schema: AlternativeQueriesSchema,
      signal,
      maxRetries: 1,
      prompt: [
        'The public web search returned zero sources. Propose up to 2 concise (2-5 words) English encyclopedic search queries (suitable for web, Wikipedia, and Crossref search) to verify this topic.',
        'Return JSON: { "queries": ["query 1", "query 2"] }.',
        JSON.stringify(topic)
      ].join('\n')
    })
    alternatives = altResult.queries.filter((q) => q.toLowerCase() !== topic.query.toLowerCase())
  } catch (error) {
    signal.throwIfAborted()
    void error
  }
  for (const query of alternatives.slice(0, 2)) {
    signal.throwIfAborted()
    onLog?.(`[research] Trying alternative query "${query}"…`)
    const found = await runSequentialSourceQuery({
      runner,
      state,
      projectId,
      query,
      maxResults: 4,
      fetchTopPages: 2,
      usePublicFallbacks,
      signal
    })
    if (found.sources.length > 0) {
      return { sources: found.sources, queryUsed: query, providerLabel: found.providerLabel }
    }
  }
  return { sources: [], queryUsed: topic.query, providerLabel: 'none' }
}

export async function researchMotion3dIdea(
  projectId: string,
  idea: NonNullable<VideoStudioGeneration['idea']>,
  request: VideoProducerRequest,
  signal: AbortSignal,
  options?: {
    searchRunner?: ResearchSearchRunner
    projectDir?: string
    historyPath?: string
    themes?: readonly string[]
    onLog?: (line: string) => void
  }
): Promise<Motion3dResearchContext> {
  const usePublicFallbacks = options?.searchRunner === undefined
  const runner: ResearchSearchRunner = options?.searchRunner ?? getDefaultMotion3dSearchRunner()
  const searchState: SequentialSearchState = { primaryUnavailable: false }
  const historyPath = options?.historyPath ?? resolveTopicHistoryPath(options?.projectDir)
  const history = await loadTopicHistory(historyPath)
  const themes = options?.themes ?? (await loadChannelThemes(options?.projectDir))

  options?.onLog?.(
    idea.mode === 'auto'
      ? '[research] Discovering fresh explainer topics…'
      : '[research] Preparing research query for brief…'
  )
  const discoveryQuery =
    idea.mode === 'auto'
      ? idea.theme?.replace(/\s+/g, ' ').slice(0, 240) || themes[0] || 'everyday science explainer'
      : undefined
  const discoverySources = discoveryQuery
    ? (
        await runSequentialSourceQuery({
          runner,
          state: searchState,
          projectId,
          query: discoveryQuery,
          maxResults: 4,
          fetchTopPages: 0,
          usePublicFallbacks,
          signal
        })
      ).sources
    : []

  const { artifact, rankedPassing } = await discoverAndScoreTopics({
    idea,
    request,
    history: history.entries,
    themes,
    signal,
    discoveryHints: discoverySources.map(({ title, snippet }) => ({ title, snippet }))
  })
  options?.onLog?.(
    `[research] Evaluated ${artifact.candidates.length} candidates (${rankedPassing.length} passing)`
  )

  const failedTopics: { title: string; query: string; status: 'riset_gagal' }[] = []

  for (const candidate of rankedPassing.slice(0, 4)) {
    signal.throwIfAborted()
    const query = candidate.query ?? candidate.title
    options?.onLog?.(`[research] Deep research (1/3 · mechanism): "${candidate.title}"…`)
    const initial = await searchWithAlternativeQueries({
      runner,
      state: searchState,
      projectId,
      topic: { title: candidate.title, angle: candidate.coreConcept, query },
      request,
      usePublicFallbacks,
      onLog: options?.onLog,
      signal
    })
    if (initial.sources.length === 0) {
      options?.onLog?.(`[research] No web sources found for "${candidate.title}", trying next…`)
      failedTopics.push({ title: candidate.title, query: initial.queryUsed, status: 'riset_gagal' })
      await appendTopicHistory(historyPath, {
        title: candidate.title,
        coreConcept: candidate.coreConcept,
        status: 'riset_gagal',
        domain: candidate.domain,
        query: initial.queryUsed
      }).catch(() => {})
      continue
    }
    options?.onLog?.(
      `[research] Deep research (1/3): found ${initial.sources.length} sources (${initial.providerLabel})`
    )

    const expanded = await expandDeepResearchSequentially({
      runner,
      state: searchState,
      projectId,
      topic: { title: candidate.title, angle: candidate.coreConcept, query: initial.queryUsed },
      initialSources: initial.sources,
      request,
      usePublicFallbacks,
      onLog: options?.onLog,
      signal
    })

    const mapped = enrichResearchSourcesWithQuality(mapResearchSources(expanded.sources, null))
    options?.onLog?.(
      `[research] Building claim ledger from ${mapped.length} verified sources for "${candidate.title}"…`
    )
    const ledger = await buildClaimLedger({
      request,
      topic: `${candidate.title} — ${candidate.coreConcept}`,
      sources: mapped,
      signal
    })
    options?.onLog?.(
      `[research] Selected "${candidate.title}" (${mapped.length} sources, ${ledger.claims.length} claims)`
    )
    await appendTopicHistory(historyPath, {
      title: candidate.title,
      coreConcept: candidate.coreConcept,
      status: 'used',
      domain: candidate.domain,
      query: initial.queryUsed
    }).catch(() => {})
    if (idea.mode === 'auto' && rankedPassing.length > 1) {
      const usedIds = new Set([
        candidate.id,
        ...failedTopics.map((f) => rankedPassing.find((c) => c.title === f.title)?.id ?? '')
      ])
      await enqueueUnusedPassingTopics(
        resolveTopicQueuePath(options?.projectDir),
        rankedPassing,
        usedIds
      ).catch(() => {})
    }

    const reportLines = [
      `# ${candidate.title}`,
      '',
      candidate.coreConcept,
      '',
      `Search query: ${initial.queryUsed}`,
      ...(expanded.deepNotes.length ? ['', ...expanded.deepNotes] : [])
    ]

    return {
      brief: idea.mode === 'manual' ? idea.text : `${candidate.title}\n\n${candidate.coreConcept}`,
      report: reportLines.join('\n'),
      sources: mapped,
      outline: expanded.outline,
      claims: ledger.claims,
      topicSelection: { ...artifact, selectedId: candidate.id, query: initial.queryUsed },
      ...(failedTopics.length ? { failedTopics } : {})
    }
  }

  throw new Error('video_studio_auto_3d_research_failed')
}

export async function writeMotion3dResearch(
  directory: string,
  { report, sources, claims, topicSelection }: Motion3dResearchContext
): Promise<void> {
  await mkdir(join(directory, 'references'), { recursive: true })
  await Promise.all([
    writeFile(
      join(directory, 'references', 'sources.json'),
      `${JSON.stringify({ schemaVersion: 1, sources }, null, 2)}\n`
    ),
    writeFile(
      join(directory, 'references', 'research-notes.md'),
      syncResearchNotesMarkdown(report, sources)
    ),
    ...(claims?.length ? [writeClaimLedger(directory, { schemaVersion: 1, claims })] : []),
    ...(topicSelection ? [writeTopicSelectionArtifact(directory, topicSelection)] : [])
  ])
}
