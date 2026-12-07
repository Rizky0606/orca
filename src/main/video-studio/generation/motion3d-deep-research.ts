import * as z from 'zod'
import type { GeneralChatSource } from '../../../shared/general-chat/general-chat-research-contract'
import {
  fetchWikipediaDeepExtract,
  searchCrossrefSources,
  searchEuropePmcSources,
  searchLocalSearxng,
  searchWikipediaPublicSources,
  type ResearchSearchRunner
} from './motion3d-web-search-adapter'
import { filterUsableResearchSources, isJunkScrapedSource } from './motion3d-source-hygiene'
import { requestValidatedProducerJson, type VideoProducerRequest } from './video-producer-planning'

const DeepResearchFollowupSchema = z.strictObject({
  angles: z
    .array(
      z.strictObject({
        label: z.string().trim().min(1).max(60),
        focus: z.string().trim().min(1).max(180),
        query: z.string().trim().min(1).max(160),
        preferAcademic: z.boolean().optional()
      })
    )
    .min(1)
    .max(2)
})

export type SequentialSearchState = {
  primaryUnavailable: boolean
}

export async function runSequentialSourceQuery(params: {
  runner: ResearchSearchRunner
  state: SequentialSearchState
  projectId: string
  query: string
  maxResults: number
  fetchTopPages: number
  preferAcademic?: boolean
  usePublicFallbacks: boolean
  signal: AbortSignal
}): Promise<{ sources: GeneralChatSource[]; providerLabel: string }> {
  const {
    runner,
    state,
    projectId,
    query,
    maxResults,
    fetchTopPages,
    preferAcademic = false,
    usePublicFallbacks,
    signal
  } = params
  if (!state.primaryUnavailable) {
    try {
      const primary = await runner({
        sessionId: projectId,
        query,
        maxResults,
        fetchTopPages,
        signal
      })
      const usablePrimary = filterUsableResearchSources(primary.sources)
      if (usablePrimary.length > 0) {
        return { sources: usablePrimary, providerLabel: primary.providerUsed }
      }
      if (usePublicFallbacks && primary.providerUsed === 'duckduckgo') {
        state.primaryUnavailable = true
      }
    } catch (error) {
      signal.throwIfAborted()
      void error
      if (usePublicFallbacks) {
        state.primaryUnavailable = true
      }
    }
  }

  const searx = filterUsableResearchSources(
    await searchLocalSearxng(projectId, query, maxResults, signal).catch(() => [])
  )
  if (searx.length > 0) {
    return { sources: searx, providerLabel: 'searxng' }
  }

  if (!usePublicFallbacks) {
    return { sources: [], providerLabel: 'none' }
  }

  const collected: GeneralChatSource[] = []
  const used: string[] = []
  if (preferAcademic) {
    const crossref = await searchCrossrefSources(projectId, query, 3, signal).catch(() => [])
    if (crossref.length > 0) {
      collected.push(...crossref)
      used.push('crossref')
    }
    if (collected.length < 2) {
      signal.throwIfAborted()
      const epmc = await searchEuropePmcSources(projectId, query, 2, signal).catch(() => [])
      if (epmc.length > 0) {
        collected.push(...epmc)
        used.push('europepmc')
      }
    }
    if (collected.length === 0) {
      signal.throwIfAborted()
      const wiki = await searchWikipediaPublicSources(projectId, query, maxResults, signal).catch(
        () => []
      )
      if (wiki.length > 0) {
        collected.push(...wiki)
        used.push('wikipedia')
      }
    }
  } else {
    const wiki = await searchWikipediaPublicSources(projectId, query, maxResults, signal).catch(
      () => []
    )
    if (wiki.length > 0) {
      collected.push(...wiki)
      used.push('wikipedia')
    }
    if (collected.length < 3) {
      signal.throwIfAborted()
      const crossref = await searchCrossrefSources(projectId, query, 2, signal).catch(() => [])
      if (crossref.length > 0) {
        collected.push(...crossref)
        used.push('crossref')
      }
    }
  }
  return { sources: collected, providerLabel: used.join('+') || 'none' }
}

function mergeUniqueSources(
  existing: readonly GeneralChatSource[],
  incoming: readonly GeneralChatSource[]
): GeneralChatSource[] {
  const seen = new Set(existing.map((item) => item.url.toLowerCase()))
  const merged = [...existing]
  for (const item of incoming) {
    if (isJunkScrapedSource(item)) {
      continue
    }
    const key = item.url.toLowerCase()
    if (!seen.has(key)) {
      seen.add(key)
      merged.push(item)
    }
  }
  return merged
}

export async function expandDeepResearchSequentially(params: {
  runner: ResearchSearchRunner
  state: SequentialSearchState
  projectId: string
  topic: { title: string; angle: string; query: string }
  initialSources: readonly GeneralChatSource[]
  request: VideoProducerRequest
  usePublicFallbacks: boolean
  onLog?: (line: string) => void
  signal: AbortSignal
}): Promise<{
  sources: GeneralChatSource[]
  outline: { title: string; notes?: string }[]
  deepNotes: string[]
}> {
  const {
    runner,
    state,
    projectId,
    topic,
    initialSources,
    request,
    usePublicFallbacks,
    onLog,
    signal
  } = params
  let merged = [...initialSources]
  const outline: { title: string; notes?: string }[] = [
    { title: 'Core mechanism', notes: topic.angle }
  ]
  const deepNotes: string[] = []

  if (usePublicFallbacks) {
    const topWiki = merged.find((src) => src.domain.endsWith('wikipedia.org'))
    if (topWiki) {
      onLog?.(`[research] Reading deep article "${topWiki.title}"…`)
      const deepText = await fetchWikipediaDeepExtract(topWiki, signal).catch(() => null)
      if (deepText && deepText.length > topWiki.snippet.length) {
        merged = merged.map((src) =>
          src.url === topWiki.url ? { ...src, snippet: deepText.slice(0, 1000) } : src
        )
        deepNotes.push(`Deep extract (${topWiki.title}): ${deepText}`)
      }
    }
  }

  let angles: z.infer<typeof DeepResearchFollowupSchema>['angles'] = []
  try {
    const planned = await requestValidatedProducerJson({
      request,
      role: 'research',
      schema: DeepResearchFollowupSchema,
      signal,
      maxRetries: 0,
      prompt: [
        'We already found initial sources on the core mechanism of this video topic. Plan 2 focused sequential follow-up research angles to make the explainer truly accurate and fascinating:',
        '1. Misconception & real-world measurement/study (preferAcademic: true)',
        '2. Surprising edge case, physical limit, or counter-intuitive fact (preferAcademic: false)',
        'Use concise 2-5 word English search queries.',
        'Return JSON: { "angles": [{ "label", "focus", "query", "preferAcademic": boolean }] }.',
        JSON.stringify({
          topic,
          initialTitles: merged.slice(0, 4).map((s) => s.title)
        })
      ].join('\n')
    })
    angles = planned.angles
  } catch (error) {
    signal.throwIfAborted()
    void error
  }

  for (const [idx, angle] of angles.entries()) {
    signal.throwIfAborted()
    onLog?.(
      `[research] Deep research (${idx + 2}/${angles.length + 1} · ${angle.label}): "${angle.query}"…`
    )
    const beforeCount = merged.length
    const found = await runSequentialSourceQuery({
      runner,
      state,
      projectId,
      query: angle.query,
      maxResults: 3,
      fetchTopPages: 1,
      preferAcademic: angle.preferAcademic,
      usePublicFallbacks,
      signal
    })
    merged = mergeUniqueSources(merged, found.sources)
    const added = merged.length - beforeCount
    onLog?.(
      `[research] Deep research (${idx + 2}/${angles.length + 1}): +${added} new sources (${found.providerLabel})`
    )
    outline.push({ title: angle.label, notes: angle.focus })
  }

  return { sources: merged.slice(0, 10), outline, deepNotes }
}
