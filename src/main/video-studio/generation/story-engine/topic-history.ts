import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import * as z from 'zod'

export const TopicHistoryStatusSchema = z.enum(['used', 'riset_gagal', 'rejected'])
export type TopicHistoryStatus = z.infer<typeof TopicHistoryStatusSchema>

export const TopicHistoryEntrySchema = z.strictObject({
  title: z.string().trim().min(1).max(120),
  coreConcept: z.string().trim().min(1).max(280),
  date: z.string().trim().min(1).max(40),
  status: TopicHistoryStatusSchema,
  domain: z.string().trim().min(1).max(64).optional(),
  query: z.string().trim().min(1).max(240).optional()
})

export const TopicHistorySchema = z.strictObject({
  schemaVersion: z.literal(1).default(1),
  entries: z.array(TopicHistoryEntrySchema).max(2000)
})

export type TopicHistoryEntry = z.infer<typeof TopicHistoryEntrySchema>
export type TopicHistory = z.infer<typeof TopicHistorySchema>

export const DEFAULT_CHANNEL_THEMES: readonly string[] = [
  'fisika benda sehari-hari (everyday physics in household objects)',
  'biologi tubuh dan alam sekitar (everyday biology and human senses)',
  'ekonomi perilaku dan uang harian (everyday economics and incentives)',
  'teknologi di balik gawai harian (how everyday tech works inside)',
  'matematika tersembunyi di sekitar kita (hidden math patterns in daily life)',
  'kesehatan umum dan mekanisme sederhana (general health mechanisms explained physically)'
]

const ChannelThemesConfigSchema = z.strictObject({
  schemaVersion: z.literal(1).default(1),
  themes: z.array(z.string().trim().min(1).max(200)).min(1).max(32)
})

const STOP_WORDS = new Set([
  'the',
  'and',
  'for',
  'how',
  'why',
  'what',
  'that',
  'this',
  'with',
  'from',
  'into',
  'does',
  'work',
  'works',
  'yang',
  'dan',
  'dari',
  'pada',
  'untuk',
  'dengan',
  'kenapa',
  'mengapa',
  'bagaimana',
  'apa',
  'bisa',
  'dalam',
  'di',
  'ke'
])

export function normalizeTopicTitle(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

export function tokenizeTopicText(text: string): Set<string> {
  const normalized = normalizeTopicTitle(text)
  const tokens = normalized
    .split(' ')
    .filter((token) => token.length >= 2 && !STOP_WORDS.has(token))
  return new Set(tokens)
}

export function jaccardSimilarity(left: ReadonlySet<string>, right: ReadonlySet<string>): number {
  if (left.size === 0 && right.size === 0) {
    return 1
  }
  if (left.size === 0 || right.size === 0) {
    return 0
  }
  let intersection = 0
  for (const token of left) {
    if (right.has(token)) {
      intersection += 1
    }
  }
  const union = left.size + right.size - intersection
  return union === 0 ? 0 : intersection / union
}

export function findTopicDuplicate(
  candidate: { title: string; coreConcept: string },
  history: readonly TopicHistoryEntry[],
  threshold = 0.6
): string | null {
  const normalizedTitle = normalizeTopicTitle(candidate.title)
  const titleTokens = tokenizeTopicText(candidate.title)
  const combinedTokens = tokenizeTopicText(`${candidate.title} ${candidate.coreConcept}`)

  for (const entry of history) {
    if (normalizeTopicTitle(entry.title) === normalizedTitle) {
      return entry.title
    }
    const entryTitleTokens = tokenizeTopicText(entry.title)
    if (jaccardSimilarity(titleTokens, entryTitleTokens) >= threshold) {
      return entry.title
    }
    const entryCombinedTokens = tokenizeTopicText(`${entry.title} ${entry.coreConcept}`)
    if (jaccardSimilarity(combinedTokens, entryCombinedTokens) >= threshold) {
      return entry.title
    }
  }
  return null
}

export function resolveTopicHistoryPath(projectDir?: string): string | undefined {
  const envPath = process.env.ORCA_VIDEO_STUDIO_TOPIC_HISTORY?.trim()
  if (envPath) {
    return envPath
  }
  return projectDir ? join(dirname(projectDir), 'topic-history.json') : undefined
}

export async function loadTopicHistory(historyPath?: string): Promise<TopicHistory> {
  if (!historyPath) {
    return { schemaVersion: 1, entries: [] }
  }
  const raw = await readFile(historyPath, 'utf8').catch(() => null)
  if (!raw) {
    return { schemaVersion: 1, entries: [] }
  }
  try {
    const parsed = TopicHistorySchema.safeParse(JSON.parse(raw))
    return parsed.success ? parsed.data : { schemaVersion: 1, entries: [] }
  } catch {
    return { schemaVersion: 1, entries: [] }
  }
}

export async function appendTopicHistory(
  historyPath: string | undefined,
  entry: Omit<TopicHistoryEntry, 'date'> & { date?: string }
): Promise<TopicHistory> {
  const current = await loadTopicHistory(historyPath)
  const normalizedTitle = normalizeTopicTitle(entry.title)
  const nextEntry: TopicHistoryEntry = {
    ...entry,
    date: entry.date ?? new Date().toISOString().slice(0, 10)
  }
  const filtered = current.entries.filter(
    (item) => normalizeTopicTitle(item.title) !== normalizedTitle
  )
  const next: TopicHistory = {
    schemaVersion: 1,
    entries: [...filtered, nextEntry].slice(-2000)
  }
  if (historyPath) {
    await mkdir(dirname(historyPath), { recursive: true })
    const tmp = `${historyPath}.${randomUUID()}.tmp`
    await writeFile(tmp, `${JSON.stringify(next, null, 2)}\n`, 'utf8')
    try {
      await rename(tmp, historyPath)
    } catch (error) {
      await rm(tmp, { force: true }).catch(() => {})
      throw error
    }
  }
  return next
}

export async function loadChannelThemes(projectDir?: string): Promise<string[]> {
  const envRaw = process.env.ORCA_VIDEO_STUDIO_CHANNEL_THEMES?.trim()
  if (envRaw) {
    const split = envRaw
      .split('|')
      .map((item) => item.trim())
      .filter(Boolean)
    if (split.length > 0) {
      return split.slice(0, 32)
    }
  }
  const candidates = [
    projectDir ? join(projectDir, 'channel-themes.json') : undefined,
    projectDir ? join(dirname(projectDir), 'channel-themes.json') : undefined
  ].filter((entry): entry is string => Boolean(entry))
  for (const candidate of candidates) {
    const raw = await readFile(candidate, 'utf8').catch(() => null)
    if (!raw) {
      continue
    }
    try {
      const parsed = ChannelThemesConfigSchema.safeParse(JSON.parse(raw))
      if (parsed.success) {
        return parsed.data.themes
      }
    } catch {
      continue
    }
  }
  return [...DEFAULT_CHANNEL_THEMES]
}
