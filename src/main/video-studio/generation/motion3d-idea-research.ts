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
import type { Motion3dResearchContext } from './motion3d-research-draft'
import {
  getDefaultMotion3dSearchRunner,
  searchLocalSearxng,
  searchWikipediaPublicSources,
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

async function runLayeredSearch(
  runner: ResearchSearchRunner,
  projectId: string,
  query: string,
  fetchTopPages: number,
  signal: AbortSignal
): Promise<GeneralChatSource[]> {
  try {
    const primary = await runner({
      sessionId: projectId,
      query,
      maxResults: 5,
      fetchTopPages,
      signal
    })
    if (primary.sources.length > 0) {
      return primary.sources
    }
  } catch (error) {
    signal.throwIfAborted()
    void error
  }
  const searx = await searchLocalSearxng(projectId, query, 5, signal).catch(() => [])
  if (searx.length > 0) {
    return searx
  }
  return searchWikipediaPublicSources(projectId, query, 5, signal).catch(() => [])
}

async function searchWithAlternativeQueries(params: {
  runner: ResearchSearchRunner
  projectId: string
  topic: { title: string; angle: string; query: string }
  request: VideoProducerRequest
  signal: AbortSignal
}): Promise<{ sources: GeneralChatSource[]; queryUsed: string }> {
  const { runner, projectId, topic, request, signal } = params
  const first = await runLayeredSearch(runner, projectId, topic.query, 3, signal)
  if (first.length > 0) {
    return { sources: first, queryUsed: topic.query }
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
        'The public web search returned zero sources. Propose up to 2 concise (2-5 words) English encyclopedic search queries (suitable for web and Wikipedia search) to verify this topic.',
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
    const found = await runLayeredSearch(runner, projectId, query, 3, signal)
    if (found.length > 0) {
      return { sources: found, queryUsed: query }
    }
  }
  return { sources: [], queryUsed: topic.query }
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
  const runner: ResearchSearchRunner = options?.searchRunner ?? getDefaultMotion3dSearchRunner()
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
    ? await runLayeredSearch(runner, projectId, discoveryQuery, 0, signal)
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
    options?.onLog?.(`[research] Verifying web sources for "${candidate.title}"…`)
    const { sources: rawSources, queryUsed } = await searchWithAlternativeQueries({
      runner,
      projectId,
      topic: { title: candidate.title, angle: candidate.coreConcept, query },
      request,
      signal
    })
    const mapped = enrichResearchSourcesWithQuality(mapResearchSources(rawSources, null))
    if (mapped.length === 0) {
      options?.onLog?.(`[research] No web sources found for "${candidate.title}", trying next…`)
      failedTopics.push({ title: candidate.title, query: queryUsed, status: 'riset_gagal' })
      await appendTopicHistory(historyPath, {
        title: candidate.title,
        coreConcept: candidate.coreConcept,
        status: 'riset_gagal',
        domain: candidate.domain,
        query: queryUsed
      }).catch(() => {})
      continue
    }

    options?.onLog?.(
      `[research] Building claim ledger from ${mapped.length} sources for "${candidate.title}"…`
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
      query: queryUsed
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

    return {
      brief: idea.mode === 'manual' ? idea.text : `${candidate.title}\n\n${candidate.coreConcept}`,
      report: `# ${candidate.title}\n\n${candidate.coreConcept}\n\nSearch query: ${queryUsed}`,
      sources: mapped,
      outline: [],
      claims: ledger.claims,
      topicSelection: { ...artifact, selectedId: candidate.id, query: queryUsed },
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
