import { readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'

type SourceRecord = { title?: string; url?: string; domain?: string }
type AnalogyRecord = {
  concept?: string
  coreIdea?: string
  revealLine?: string
  analogy?: { object?: string }
}
type TopicRecord = {
  theme?: string
  selectedId?: string
  candidates?: { id?: string; title?: string; domain?: string; coreConcept?: string }[]
}

async function readJsonSafe<T>(filePath: string): Promise<T | null> {
  const raw = await readFile(filePath, 'utf8').catch(() => null)
  if (!raw) {
    return null
  }
  try {
    return JSON.parse(raw) as T
  } catch {
    return null
  }
}

export async function buildPublishMetadata(projectDir: string) {
  const project = await readJsonSafe<{ title?: string; prompt?: string }>(
    join(projectDir, 'project.json')
  )
  const sourcesDoc = await readJsonSafe<{ sources?: SourceRecord[] }>(
    join(projectDir, 'references', 'sources.json')
  )
  const analogy = await readJsonSafe<AnalogyRecord>(join(projectDir, 'references', 'analogy.json'))
  const topic = await readJsonSafe<TopicRecord>(join(projectDir, 'references', 'topic.json'))

  const selectedTopic = topic?.candidates?.find((c) => c.id === topic.selectedId)
  const rawTitle = selectedTopic?.title || project?.title || '3D Explainer'
  const title = rawTitle.trim().slice(0, 100)

  const sources = (sourcesDoc?.sources ?? [])
    .filter((s) => s.url)
    .slice(0, 8)
    .map((s) => ({ title: s.title || s.domain || s.url!, url: s.url! }))

  const rawTags = [
    'shorts',
    'explainer',
    '3danimation',
    selectedTopic?.domain,
    analogy?.concept,
    analogy?.analogy?.object
  ]
    .filter((entry): entry is string => Boolean(entry?.trim()))
    .flatMap((entry) => entry.toLowerCase().split(/[,/]+/))
    .map((tag) => tag.replace(/[^\p{L}\p{N}\s-]/gu, '').trim())
    .filter((tag) => tag.length >= 2 && tag.length <= 32)
  const tags = [...new Set(rawTags)].slice(0, 15)

  const descriptionLines = [
    analogy?.revealLine || analogy?.coreIdea || project?.prompt || title,
    analogy?.analogy?.object ? `Analogi: ${analogy.analogy.object}` : '',
    '',
    sources.length ? 'Sumber:' : '',
    ...sources.map((s, i) => `${i + 1}. ${s.title} — ${s.url}`),
    '',
    tags
      .slice(0, 5)
      .map((tag) => `#${tag.replace(/\s+/g, '')}`)
      .join(' ')
  ].filter((line, index, arr) => line !== '' || (index > 0 && arr[index - 1] !== ''))

  return {
    schemaVersion: 1,
    approvalRequired: true,
    title,
    description: descriptionLines.join('\n').trim(),
    tags,
    sources,
    generatedAt: new Date().toISOString()
  }
}

async function run() {
  const { values } = parseArgs({
    options: {
      project: { type: 'string' },
      help: { type: 'boolean' }
    }
  })
  if (values.help || !values.project) {
    process.stdout.write(
      'pnpm exec tsx config/scripts/video-studio/export-publish-metadata.mts --project <projectDir>\n'
    )
    return
  }
  const projectDir = resolve(values.project)
  const metadata = await buildPublishMetadata(projectDir)
  await writeFile(
    join(projectDir, 'publish-metadata.json'),
    `${JSON.stringify(metadata, null, 2)}\n`,
    'utf8'
  )
  await writeFile(join(projectDir, 'publish-description.txt'), `${metadata.description}\n`, 'utf8')
  process.stdout.write(`${JSON.stringify(metadata, null, 2)}\n`)
}

await run()
