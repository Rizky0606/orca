import { describe, expect, it } from 'vitest'
import { runSequentialSourceQuery } from './motion3d-deep-research'
import { filterUsableResearchSources, isJunkScrapedSource } from './motion3d-source-hygiene'

describe('motion3d-source-hygiene', () => {
  it('detects browser-verification and bot-wall pages', () => {
    expect(
      isJunkScrapedSource({
        title: 'Browser Verification | UBC Cybersecurity',
        snippet:
          'Before continuing, we need to confirm that your browser supports JavaScript required.'
      })
    ).toBe(true)
    expect(
      isJunkScrapedSource({
        title: 'Just a moment...',
        snippet: 'Checking your browser before accessing the site. Enable JavaScript and cookies.'
      })
    ).toBe(true)
    expect(
      isJunkScrapedSource({
        title: '403 Access Denied',
        snippet: 'Access Denied. Please complete the CAPTCHA to continue.'
      })
    ).toBe(true)
    expect(
      isJunkScrapedSource({
        title: 'Attention Required! | Cloudflare',
        snippet: 'Please complete the security check to access this page.'
      })
    ).toBe(true)
    expect(
      isJunkScrapedSource({
        title: 'Example Domain',
        snippet: 'You must enable JavaScript in your browser to view this page.'
      })
    ).toBe(true)
  })

  it('keeps genuine explanatory articles and physics pages', () => {
    const kept = filterUsableResearchSources([
      {
        title: 'Browser Verification | UBC',
        snippet: 'Running browser verification... JavaScript required.'
      },
      {
        title: 'What Is Rolling Resistance in Cycling?',
        snippet: 'Rolling resistance is the force that opposes a tire as it rolls along the ground.'
      }
    ])
    expect(kept).toHaveLength(1)
    expect(kept[0]!.title).toContain('Rolling Resistance')
  })

  it('drops bot-wall primary search sources in runSequentialSourceQuery so fallback can run', async () => {
    const result = await runSequentialSourceQuery({
      runner: async ({ sessionId, query }) => ({
        query,
        providerUsed: 'duckduckgo',
        fallbackUsed: false,
        warnings: [],
        sources: [
          {
            id: 'bot-1',
            sessionId,
            query,
            url: 'https://example.edu/verify',
            title: 'Browser Verification | UBC Cybersecurity',
            domain: 'example.edu',
            snippet: 'Running browser verification... JavaScript required to continue.',
            provider: 'duckduckgo',
            origin: 'web-search',
            fetchedAt: 1_700_000_000_000
          }
        ]
      }),
      state: { primaryUnavailable: false },
      projectId: 'p1',
      query: 'rolling resistance physics',
      maxResults: 3,
      fetchTopPages: 1,
      usePublicFallbacks: false,
      signal: new AbortController().signal
    })

    expect(result.sources).toEqual([])
    expect(result.providerLabel).toBe('none')
  })
})
