import * as z from 'zod'
import type {
  ConfigurableSearchProvider,
  GeneralChatSource
} from '../../../shared/general-chat/general-chat-research-contract'
import {
  deterministicSourceId,
  GeneralChatWebSearchService,
  type ExecuteWebSearchInput,
  type ExecuteWebSearchOutput
} from '../../general-chat/search/general-chat-web-search-service'
import {
  getSharedSearchProviderKeyStore,
  type SearchProviderKeyStore
} from '../../general-chat/search/search-provider-key-store'
import { getMainHttpClient } from '../../network/http-client'

const SearxngResponseSchema = z.object({
  results: z
    .array(
      z.object({
        url: z.string().url(),
        title: z.string().optional(),
        content: z.string().optional()
      })
    )
    .default([])
})

const WikipediaQueryResponseSchema = z.object({
  query: z
    .object({
      pages: z
        .array(
          z.object({
            title: z.string().optional(),
            fullurl: z.string().url().optional(),
            extract: z.string().optional()
          })
        )
        .default([])
    })
    .optional()
})

const ENV_SEARCH_KEYS: Record<ConfigurableSearchProvider, string> = {
  tavily: 'TAVILY_API_KEY',
  brave: 'BRAVE_API_KEY',
  exa: 'EXA_API_KEY'
}

export type ResearchSearchRunner = (input: ExecuteWebSearchInput) => Promise<ExecuteWebSearchOutput>

function createEnvAwareSearchKeyStore(): SearchProviderKeyStore {
  const shared = getSharedSearchProviderKeyStore()
  const store = Object.create(shared) as SearchProviderKeyStore
  store.getApiKey = async (provider: ConfigurableSearchProvider) => {
    const stored = await shared.getApiKey(provider)
    if (stored) {
      return stored
    }
    const envKey = process.env[ENV_SEARCH_KEYS[provider]]?.trim()
    return envKey || null
  }
  return store
}

function isAllowedSearxngUrl(value: string): boolean {
  if (!URL.canParse(value)) {
    return false
  }
  return (
    /^https:\/\//i.test(value) ||
    /^http:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?(?:[/?#]|$)/i.test(value)
  )
}

export async function searchLocalSearxng(
  sessionId: string,
  query: string,
  maxResults: number,
  signal: AbortSignal
): Promise<GeneralChatSource[]> {
  const baseUrl = process.env.ORCA_VIDEO_STUDIO_SEARXNG_URL?.trim()
  if (!baseUrl || !isAllowedSearxngUrl(baseUrl)) {
    return []
  }
  const endpoint = new URL('/search', baseUrl)
  endpoint.searchParams.set('q', query)
  endpoint.searchParams.set('format', 'json')
  const response = await getMainHttpClient().fetch(endpoint.toString(), {
    method: 'GET',
    headers: { accept: 'application/json' },
    credentials: 'omit',
    redirect: 'error',
    signal
  })
  if (!response.ok) {
    return []
  }
  const parsed = SearxngResponseSchema.safeParse(await response.json())
  if (!parsed.success) {
    return []
  }
  const now = Date.now()
  const results: GeneralChatSource[] = []
  for (const item of parsed.data.results.slice(0, maxResults)) {
    try {
      const url = new URL(item.url)
      if (url.protocol !== 'http:' && url.protocol !== 'https:') {
        continue
      }
      results.push({
        id: deterministicSourceId(url.toString()),
        sessionId,
        query,
        url: url.toString(),
        title: (item.title || url.hostname).slice(0, 400),
        domain: url.hostname.replace(/^www\./, ''),
        snippet: (item.content || '').slice(0, 1000),
        provider: 'duckduckgo',
        origin: 'web-search',
        fetchedAt: now
      })
    } catch {
      continue
    }
  }
  return results
}

function wikipediaLangOrder(query: string): readonly ('en' | 'id')[] {
  const idHits = query
    .toLowerCase()
    .match(/\b(kenapa|mengapa|bagaimana|telinga|listrik|panas|air|tubuh|benda|cara|harga)\b/g)
  return (idHits?.length ?? 0) >= 2 ? ['id', 'en'] : ['en', 'id']
}

async function queryWikipediaHost(
  lang: 'en' | 'id',
  sessionId: string,
  query: string,
  maxResults: number,
  signal: AbortSignal
): Promise<GeneralChatSource[]> {
  const endpoint = new URL(`https://${lang}.wikipedia.org/w/api.php`)
  endpoint.searchParams.set('action', 'query')
  endpoint.searchParams.set('generator', 'search')
  endpoint.searchParams.set('gsrsearch', query)
  endpoint.searchParams.set('gsrlimit', String(Math.min(6, Math.max(1, maxResults))))
  endpoint.searchParams.set('prop', 'extracts|info')
  endpoint.searchParams.set('exintro', '1')
  endpoint.searchParams.set('explaintext', '1')
  endpoint.searchParams.set('exchars', '900')
  endpoint.searchParams.set('inprop', 'url')
  endpoint.searchParams.set('format', 'json')
  endpoint.searchParams.set('formatversion', '2')

  const timeoutSignal = AbortSignal.timeout(12_000)
  const combined = AbortSignal.any([signal, timeoutSignal])
  const response = await getMainHttpClient().fetch(endpoint.toString(), {
    method: 'GET',
    headers: {
      accept: 'application/json',
      'user-agent': 'OrcaVideoStudio/1.0 (https://github.com/stablyai/orca)'
    },
    credentials: 'omit',
    redirect: 'error',
    signal: combined
  })
  if (!response.ok) {
    return []
  }
  const parsed = WikipediaQueryResponseSchema.safeParse(await response.json())
  if (!parsed.success || !parsed.data.query?.pages.length) {
    return []
  }
  const now = Date.now()
  const out: GeneralChatSource[] = []
  for (const page of parsed.data.query.pages) {
    if (!page.fullurl || !page.title || !page.extract?.trim()) {
      continue
    }
    out.push({
      id: deterministicSourceId(page.fullurl),
      sessionId,
      query,
      url: page.fullurl,
      title: page.title.slice(0, 400),
      domain: `${lang}.wikipedia.org`,
      snippet: page.extract.replace(/\s+/g, ' ').trim().slice(0, 1000),
      provider: 'duckduckgo',
      origin: 'web-search',
      fetchedAt: now
    })
  }
  return out
}

export async function searchWikipediaPublicSources(
  sessionId: string,
  query: string,
  maxResults: number,
  signal: AbortSignal
): Promise<GeneralChatSource[]> {
  for (const lang of wikipediaLangOrder(query)) {
    signal.throwIfAborted()
    const found = await queryWikipediaHost(lang, sessionId, query, maxResults, signal).catch(
      () => []
    )
    if (found.length > 0) {
      return found
    }
  }
  return []
}

let defaultSearchService: GeneralChatWebSearchService | null = null

export function getDefaultMotion3dSearchRunner(): ResearchSearchRunner {
  return (input) => {
    defaultSearchService ??= new GeneralChatWebSearchService({
      keyStore: createEnvAwareSearchKeyStore()
    })
    return defaultSearchService.search(input)
  }
}
