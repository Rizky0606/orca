import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import * as z from 'zod'
import type {
  VideoStudioResearchSource,
  VideoStudioSourceQualityTier
} from '../../../shared/video-studio/video-studio-storyboard-contract'
import { requestValidatedProducerJson, type VideoProducerRequest } from './video-producer-planning'

export const ClaimStatusSchema = z.enum(['didukung', 'perkiraan', 'tidak_terverifikasi'])
export type ClaimStatus = z.infer<typeof ClaimStatusSchema>

export const ClaimLedgerEntrySchema = z.strictObject({
  id: z.string().trim().min(1).max(64),
  claim: z.string().trim().min(1).max(400),
  sourceId: z.number().int().min(1),
  quote: z.string().trim().min(1).max(320),
  status: ClaimStatusSchema
})

export const ClaimLedgerSchema = z.strictObject({
  schemaVersion: z.literal(1).default(1),
  claims: z.array(ClaimLedgerEntrySchema).max(32)
})

export type ClaimLedgerEntry = z.infer<typeof ClaimLedgerEntrySchema>
export type ClaimLedger = z.infer<typeof ClaimLedgerSchema>

const HIGH_AUTHORITY_EXACT_OR_SUFFIX = [
  '.gov',
  '.gov.id',
  '.go.id',
  '.edu',
  '.edu.id',
  '.ac.id',
  '.ac.uk',
  'wikipedia.org',
  'britannica.com',
  'nature.com',
  'science.org',
  'sciencedirect.com',
  'springer.com',
  'nih.gov',
  'nasa.gov',
  'who.int',
  'ieee.org',
  'arxiv.org',
  'doi.org',
  'europepmc.org',
  'nationalgeographic.com',
  'smithsonianmag.com',
  'brin.go.id'
]

const LOW_AUTHORITY_DOMAINS = [
  'medium.com',
  'blogspot.com',
  'wordpress.com',
  'reddit.com',
  'quora.com',
  'substack.com',
  'tumblr.com',
  'pinterest.com',
  'tiktok.com',
  'facebook.com',
  'twitter.com',
  'x.com'
]

function extractHostname(source: { url?: string; domain?: string }): string {
  if (source.domain?.trim()) {
    return source.domain
      .trim()
      .toLowerCase()
      .replace(/^www\./, '')
  }
  if (source.url) {
    try {
      return new URL(source.url).hostname.toLowerCase().replace(/^www\./, '')
    } catch {
      return ''
    }
  }
  return ''
}

function matchesDomainList(hostname: string, list: readonly string[]): boolean {
  return list.some((pattern) =>
    pattern.startsWith('.')
      ? hostname.endsWith(pattern)
      : hostname === pattern || hostname.endsWith(`.${pattern}`)
  )
}

export function scoreResearchSourceQuality(source: {
  url?: string
  domain?: string
  verificationStatus?: string
  snippet?: string
}): { qualityTier: VideoStudioSourceQualityTier; qualityScore: number } {
  const host = extractHostname(source)
  if (host && matchesDomainList(host, HIGH_AUTHORITY_EXACT_OR_SUFFIX)) {
    return {
      qualityTier: 'high',
      qualityScore: source.verificationStatus === 'verified' ? 0.95 : 0.85
    }
  }
  if (host && matchesDomainList(host, LOW_AUTHORITY_DOMAINS)) {
    return {
      qualityTier: 'low',
      qualityScore: source.verificationStatus === 'verified' ? 0.35 : 0.25
    }
  }
  const hasRichSnippet = (source.snippet?.trim().length ?? 0) >= 120
  if (source.verificationStatus === 'verified' || hasRichSnippet) {
    return { qualityTier: 'medium', qualityScore: 0.65 }
  }
  return { qualityTier: 'low', qualityScore: 0.35 }
}

export function enrichResearchSourcesWithQuality(
  sources: readonly VideoStudioResearchSource[]
): VideoStudioResearchSource[] {
  const scored = sources.map((source, index) => ({
    index,
    source: {
      ...source,
      ...scoreResearchSourceQuality(source)
    }
  }))
  scored.sort(
    (left, right) =>
      (right.source.qualityScore ?? 0) - (left.source.qualityScore ?? 0) || left.index - right.index
  )
  return scored.map((entry) => entry.source)
}

function buildFallbackClaims(sources: readonly VideoStudioResearchSource[]): ClaimLedgerEntry[] {
  const claims: ClaimLedgerEntry[] = []
  for (const [index, source] of sources.slice(0, 8).entries()) {
    const excerpt = (source.snippet?.trim() || source.title).slice(0, 280)
    if (!excerpt) {
      continue
    }
    claims.push({
      id: `c${index + 1}`,
      claim: excerpt.slice(0, 240),
      sourceId: index + 1,
      quote: excerpt.slice(0, 240),
      status: source.verificationStatus === 'verified' ? 'didukung' : 'perkiraan'
    })
  }
  return claims
}

const ExtractedClaimsSchema = z.strictObject({
  claims: z.array(ClaimLedgerEntrySchema).max(24)
})

export async function buildClaimLedger(params: {
  request: VideoProducerRequest
  topic: string
  sources: readonly VideoStudioResearchSource[]
  signal: AbortSignal
}): Promise<ClaimLedger> {
  const { request, topic, sources, signal } = params
  if (!sources.length) {
    return { schemaVersion: 1, claims: [] }
  }
  const sourceSummaries = sources.slice(0, 12).map((source, index) => ({
    id: index + 1,
    title: source.title,
    domain: source.domain,
    qualityTier: source.qualityTier,
    verificationStatus: source.verificationStatus,
    excerpt: source.snippet?.slice(0, 700) ?? ''
  }))
  try {
    const extracted = await requestValidatedProducerJson({
      request,
      role: 'research',
      schema: ExtractedClaimsSchema,
      signal,
      maxRetries: 1,
      prompt: [
        'Extract a concise factual claim ledger for this educational video from the supplied sources.',
        'Return JSON: { "claims": [{ "id": "c1", "claim": "...", "sourceId": 1, "quote": "...", "status": "didukung" | "perkiraan" | "tidak_terverifikasi" }] }.',
        'Only cite sourceId values that exist in the supplied sources. Keep quotes short and faithful. Mark estimates as "perkiraan" and unsupported details as "tidak_terverifikasi".',
        JSON.stringify({ topic, sources: sourceSummaries })
      ].join('\n')
    })
    const valid = extracted.claims.filter(
      (entry) => entry.sourceId >= 1 && entry.sourceId <= sourceSummaries.length
    )
    if (valid.length > 0) {
      return { schemaVersion: 1, claims: valid }
    }
  } catch (error) {
    signal.throwIfAborted()
    // Fall back to deterministic extraction when optional ledger enrichment fails.
    void error
  }
  return { schemaVersion: 1, claims: buildFallbackClaims(sources) }
}

export async function writeClaimLedger(directory: string, ledger: ClaimLedger): Promise<void> {
  await mkdir(join(directory, 'references'), { recursive: true })
  await writeFile(
    join(directory, 'references', 'claims.json'),
    `${JSON.stringify(ledger, null, 2)}\n`,
    'utf8'
  )
}
