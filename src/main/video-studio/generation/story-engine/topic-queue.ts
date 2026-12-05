import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import * as z from 'zod'
import type { ScoredTopicCandidate } from './topic-discovery'
import { normalizeTopicTitle } from './topic-history'

export const TopicQueueStatusSchema = z.enum(['queued', 'in_progress', 'done', 'failed'])
export type TopicQueueStatus = z.infer<typeof TopicQueueStatusSchema>

export const TopicQueueItemSchema = z.strictObject({
  id: z.string().trim().min(1).max(64),
  title: z.string().trim().min(1).max(120),
  coreConcept: z.string().trim().min(1).max(280),
  domain: z.string().trim().min(1).max(64).optional(),
  query: z.string().trim().min(1).max(240).optional(),
  score: z.number().min(0).max(100),
  addedAt: z.string().trim().min(1).max(40),
  status: TopicQueueStatusSchema,
  projectDir: z.string().trim().min(1).max(512).optional()
})

export const TopicQueueSchema = z.strictObject({
  schemaVersion: z.literal(1).default(1),
  items: z.array(TopicQueueItemSchema).max(500)
})

export type TopicQueueItem = z.infer<typeof TopicQueueItemSchema>
export type TopicQueue = z.infer<typeof TopicQueueSchema>

export function resolveTopicQueuePath(projectDir?: string): string | undefined {
  const envPath = process.env.ORCA_VIDEO_STUDIO_TOPIC_QUEUE?.trim()
  if (envPath) {
    return envPath
  }
  return projectDir ? join(dirname(projectDir), 'topic-queue.json') : undefined
}

async function atomicWriteQueue(queuePath: string, queue: TopicQueue): Promise<void> {
  await mkdir(dirname(queuePath), { recursive: true })
  const tmp = `${queuePath}.${randomUUID()}.tmp`
  await writeFile(tmp, `${JSON.stringify(queue, null, 2)}\n`, 'utf8')
  try {
    await rename(tmp, queuePath)
  } catch (error) {
    await rm(tmp, { force: true }).catch(() => {})
    throw error
  }
}

export async function loadTopicQueue(queuePath?: string): Promise<TopicQueue> {
  if (!queuePath) {
    return { schemaVersion: 1, items: [] }
  }
  const raw = await readFile(queuePath, 'utf8').catch(() => null)
  if (!raw) {
    return { schemaVersion: 1, items: [] }
  }
  try {
    const parsed = TopicQueueSchema.safeParse(JSON.parse(raw))
    return parsed.success ? parsed.data : { schemaVersion: 1, items: [] }
  } catch {
    return { schemaVersion: 1, items: [] }
  }
}

export async function enqueueUnusedPassingTopics(
  queuePath: string | undefined,
  candidates: readonly ScoredTopicCandidate[],
  usedCandidateIds: ReadonlySet<string>
): Promise<number> {
  if (!queuePath) {
    return 0
  }
  const current = await loadTopicQueue(queuePath)
  const existingTitles = new Set(current.items.map((item) => normalizeTopicTitle(item.title)))
  const now = new Date().toISOString()
  let added = 0
  const nextItems = [...current.items]

  for (const candidate of candidates) {
    if (usedCandidateIds.has(candidate.id) || candidate.duplicateOf) {
      continue
    }
    const normalized = normalizeTopicTitle(candidate.title)
    if (existingTitles.has(normalized)) {
      continue
    }
    existingTitles.add(normalized)
    nextItems.push({
      id: `q-${randomUUID().slice(0, 8)}`,
      title: candidate.title,
      coreConcept: candidate.coreConcept,
      ...(candidate.domain ? { domain: candidate.domain } : {}),
      ...(candidate.query ? { query: candidate.query } : {}),
      score: candidate.total,
      addedAt: now,
      status: 'queued'
    })
    added += 1
  }

  if (added > 0) {
    await atomicWriteQueue(queuePath, { schemaVersion: 1, items: nextItems.slice(-500) })
  }
  return added
}

export async function popNextQueuedTopic(queuePath: string): Promise<TopicQueueItem | null> {
  const queue = await loadTopicQueue(queuePath)
  const candidates = queue.items
    .filter((item) => item.status === 'queued')
    .sort((left, right) => right.score - left.score)
  const next = candidates[0]
  if (!next) {
    return null
  }
  const updated: TopicQueue = {
    schemaVersion: 1,
    items: queue.items.map((item) =>
      item.id === next.id ? { ...item, status: 'in_progress' } : item
    )
  }
  await atomicWriteQueue(queuePath, updated)
  return { ...next, status: 'in_progress' }
}

export async function markQueuedTopicStatus(
  queuePath: string,
  itemId: string,
  status: 'done' | 'failed',
  projectDir?: string
): Promise<void> {
  const queue = await loadTopicQueue(queuePath)
  const updated: TopicQueue = {
    schemaVersion: 1,
    items: queue.items.map((item) =>
      item.id === itemId ? { ...item, status, ...(projectDir ? { projectDir } : {}) } : item
    )
  }
  await atomicWriteQueue(queuePath, updated)
}
