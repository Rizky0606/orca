import * as z from 'zod'
import type { GeneralChatSource } from '../../../shared/general-chat/general-chat-research-contract'
import { deterministicSourceId } from '../../general-chat/search/general-chat-web-search-service'
import { getMainHttpClient } from '../../network/http-client'

const USER_AGENT = 'OrcaVideoStudio/1.0 (https://github.com/stablyai/orca)'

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

const CrossrefResponseSchema = z.object({
  message: z
    .object({
      items: z
        .array(
          z.object({
            DOI: z.string().optional(),
            title: z.array(z.string()).optional(),
            abstract: z.string().optional(),
            'container-title': z.array(z.string()).optional()
          })
        )
        .default([])
    })
    .optional()
})

const EuropePmcResponseSchema = z.object({
  resultList: z
    .object({
      result: z
        .array(
          z.object({
            id: z.string().optional(),
            source: z.string().optional(),
            doi: z.string().optional(),
            title: z.string().optional(),
            abstractText: z.string().optional(),
            journalTitle: z.string().optional(),
            pubYear: z.string().optional()
          })
        )
        .default([])
    })
    .optional()
})

function stripXmlTags(text: string): string {
  return text
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

const QUERY_STOPWORDS = new Set(
  'the,and,for,with,from,that,this,how,why,what,when,does,yang,dan,atau,dari,pada,untuk,dengan,bisa,cara,kenapa,mengapa,bagaimana'.split(
    ','
  )
)

function queryKeywords(query: string): string[] {
  return [
    ...new Set(
      query
        .toLowerCase()
        .replace(/[^a-z0-9\s-]/g, ' ')
        .split(/\s+/)
        .filter((word) => word.length >= 3 && !QUERY_STOPWORDS.has(word))
    )
  ]
}

function isRelevantAcademicItem(query: string, title: string, abstract: string): boolean {
  const keywords = queryKeywords(query)
  if (!keywords.length) {
    return true
  }
  const haystack = `${title} ${abstract}`.toLowerCase()
  const titleLower = title.toLowerCase()
  const matched = keywords.filter((word) => haystack.includes(word)).length
  const titleMatch = keywords.some((word) => titleLower.includes(word))
  const required = keywords.length >= 3 ? 2 : 1
  return titleMatch && matched >= required
}

function wikipediaLangOrder(query: string): readonly ('en' | 'id')[] {
  const idHits = query
    .toLowerCase()
    .match(/\b(kenapa|mengapa|bagaimana|telinga|listrik|panas|air|tubuh|benda|cara|harga)\b/g)
  return (idHits?.length ?? 0) >= 2 ? ['id', 'en'] : ['en', 'id']
}

async function fetchPublicJson<T>(
  endpoint: URL,
  schema: z.ZodType<T>,
  signal: AbortSignal,
  timeoutMs = 12_000
): Promise<T | null> {
  const response = await getMainHttpClient().fetch(endpoint.toString(), {
    method: 'GET',
    headers: { accept: 'application/json', 'user-agent': USER_AGENT },
    credentials: 'omit',
    redirect: 'error',
    signal: AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)])
  })
  if (!response.ok) {
    return null
  }
  const parsed = schema.safeParse(await response.json())
  return parsed.success ? parsed.data : null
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
  endpoint.searchParams.set('gsrlimit', String(Math.min(5, Math.max(1, maxResults))))
  endpoint.searchParams.set('prop', 'extracts|info')
  endpoint.searchParams.set('exintro', '1')
  endpoint.searchParams.set('exlimit', 'max')
  endpoint.searchParams.set('explaintext', '1')
  endpoint.searchParams.set('exchars', '900')
  endpoint.searchParams.set('inprop', 'url')
  endpoint.searchParams.set('format', 'json')
  endpoint.searchParams.set('formatversion', '2')

  const data = await fetchPublicJson(endpoint, WikipediaQueryResponseSchema, signal)
  if (!data?.query?.pages.length) {
    return []
  }
  const now = Date.now()
  const out: GeneralChatSource[] = []
  for (const page of data.query.pages) {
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

export async function fetchWikipediaDeepExtract(
  source: GeneralChatSource,
  signal: AbortSignal
): Promise<string | null> {
  const match = /^https:\/\/(en|id)\.wikipedia\.org\/wiki\/(.+)$/.exec(source.url)
  if (!match) {
    return null
  }
  const endpoint = new URL(`https://${match[1]}.wikipedia.org/w/api.php`)
  endpoint.searchParams.set('action', 'query')
  endpoint.searchParams.set('titles', decodeURIComponent(match[2]!).replace(/_/g, ' '))
  endpoint.searchParams.set('prop', 'extracts')
  endpoint.searchParams.set('explaintext', '1')
  endpoint.searchParams.set('exchars', '2400')
  endpoint.searchParams.set('format', 'json')
  endpoint.searchParams.set('formatversion', '2')
  const data = await fetchPublicJson(endpoint, WikipediaQueryResponseSchema, signal, 10_000)
  const text = data?.query?.pages[0]?.extract?.replace(/\s+/g, ' ').trim()
  return text ? text.slice(0, 2200) : null
}

export async function searchCrossrefSources(
  sessionId: string,
  query: string,
  maxResults: number,
  signal: AbortSignal
): Promise<GeneralChatSource[]> {
  const endpoint = new URL('https://api.crossref.org/works')
  endpoint.searchParams.set('query', query)
  endpoint.searchParams.set('sort', 'relevance')
  endpoint.searchParams.set('filter', 'has-abstract:true')
  endpoint.searchParams.set('rows', String(Math.min(6, Math.max(2, maxResults * 2))))
  endpoint.searchParams.set('select', 'DOI,title,abstract,container-title')
  const data = await fetchPublicJson(endpoint, CrossrefResponseSchema, signal)
  if (!data?.message?.items.length) {
    return []
  }
  const now = Date.now()
  const out: GeneralChatSource[] = []
  for (const item of data.message.items) {
    const title = item.title?.[0]?.trim()
    const abstract = item.abstract ? stripXmlTags(item.abstract) : ''
    if (
      !item.DOI ||
      !title ||
      abstract.length < 60 ||
      !isRelevantAcademicItem(query, title, abstract)
    ) {
      continue
    }
    const url = `https://doi.org/${item.DOI}`
    const journal = item['container-title']?.[0]?.trim()
    out.push({
      id: deterministicSourceId(url),
      sessionId,
      query,
      url,
      title: title.slice(0, 400),
      domain: 'doi.org',
      snippet: `${journal ? `[${journal}] ` : ''}${abstract}`.slice(0, 1000),
      provider: 'duckduckgo',
      origin: 'web-search',
      fetchedAt: now
    })
    if (out.length >= maxResults) {
      break
    }
  }
  return out
}

export async function searchEuropePmcSources(
  sessionId: string,
  query: string,
  maxResults: number,
  signal: AbortSignal
): Promise<GeneralChatSource[]> {
  const endpoint = new URL('https://www.ebi.ac.uk/europepmc/webservices/rest/search')
  endpoint.searchParams.set('query', query)
  endpoint.searchParams.set('resultType', 'core')
  endpoint.searchParams.set('pageSize', String(Math.min(3, Math.max(1, maxResults))))
  endpoint.searchParams.set('format', 'json')
  const data = await fetchPublicJson(endpoint, EuropePmcResponseSchema, signal)
  if (!data?.resultList?.result.length) {
    return []
  }
  const now = Date.now()
  const out: GeneralChatSource[] = []
  for (const item of data.resultList.result) {
    const title = item.title?.trim()
    const abstract = item.abstractText ? stripXmlTags(item.abstractText) : ''
    if (!title || abstract.length < 60 || !isRelevantAcademicItem(query, title, abstract)) {
      continue
    }
    const url = item.doi
      ? `https://doi.org/${item.doi}`
      : item.id && item.source
        ? `https://europepmc.org/article/${item.source}/${item.id}`
        : null
    if (!url) {
      continue
    }
    const meta = [item.journalTitle, item.pubYear].filter(Boolean).join(', ')
    out.push({
      id: deterministicSourceId(url),
      sessionId,
      query,
      url,
      title: title.slice(0, 400),
      domain: item.doi ? 'doi.org' : 'europepmc.org',
      snippet: `${meta ? `[${meta}] ` : ''}${abstract}`.slice(0, 1000),
      provider: 'duckduckgo',
      origin: 'web-search',
      fetchedAt: now
    })
  }
  return out
}
