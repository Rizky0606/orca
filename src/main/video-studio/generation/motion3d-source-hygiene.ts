const JUNK_TITLE_PATTERNS: readonly RegExp[] = [
  /browser verification/i,
  /^just a moment\.{0,3}$/i,
  /attention required/i,
  /access denied/i,
  /verify you are human/i,
  /cloudflare/i,
  /robot check/i
]

const JUNK_SNIPPET_PATTERNS: readonly RegExp[] = [
  /running browser verification/i,
  /you must enable javascript in your browser/i,
  /javascript required[\s\S]{0,120}(?:browser|verify|continue)/i,
  /confirm[\s\S]{0,80}browser supports javascript/i,
  /checking your browser before accessing/i,
  /(?:please )?enable (?:cookies and )?javascript(?: and cookies)?/i,
  /complete the (?:security check|captcha)/i
]

export function isJunkScrapedSource(source: { title?: string; snippet?: string }): boolean {
  const title = source.title?.trim() ?? ''
  const snippet = source.snippet?.trim() ?? ''
  if (JUNK_TITLE_PATTERNS.some((pattern) => pattern.test(title))) {
    return true
  }
  if (JUNK_SNIPPET_PATTERNS.some((pattern) => pattern.test(snippet))) {
    return true
  }
  return false
}

export function filterUsableResearchSources<T extends { title?: string; snippet?: string }>(
  sources: readonly T[]
): T[] {
  return sources.filter((source) => !isJunkScrapedSource(source))
}
