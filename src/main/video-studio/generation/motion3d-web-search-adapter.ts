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

export {
  fetchWikipediaDeepExtract,
  searchCrossrefSources,
  searchEuropePmcSources,
  searchWikipediaPublicSources
} from './motion3d-public-research-sources'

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
    signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)])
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

let defaultSearchService: GeneralChatWebSearchService | null = null

export function getDefaultMotion3dSearchRunner(): ResearchSearchRunner {
  return (input) => {
    defaultSearchService ??= new GeneralChatWebSearchService({
      keyStore: createEnvAwareSearchKeyStore()
    })
    return defaultSearchService.search(input)
  }
}
