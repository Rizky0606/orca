import { appendFile, mkdir, readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import * as z from 'zod'

const RubricScore = z.number().min(0).max(10)

export const CreativeQaRubricSchema = z.strictObject({
  actionLegibility: RubricScore,
  subjectClarity: RubricScore,
  subtitleContrast: RubricScore,
  beatAlignment: RubricScore,
  depthAndFraming: RubricScore.optional()
})

export type CreativeQaRubric = z.infer<typeof CreativeQaRubricSchema>

export type QaFindingLogEntry = {
  timestamp: string
  projectId?: string
  attempt: number
  status: 'passed' | 'revision' | 'manual'
  qaScore?: number
  rubric?: CreativeQaRubric
  findings: { sceneId: string; atSeconds: number; message: string }[]
}

export function computeQaOverallScore(rubric: CreativeQaRubric): number {
  const values = [
    rubric.actionLegibility,
    rubric.subjectClarity,
    rubric.subtitleContrast,
    rubric.beatAlignment,
    ...(rubric.depthAndFraming !== undefined ? [rubric.depthAndFraming] : [])
  ]
  return Math.round((values.reduce((sum, value) => sum + value, 0) / values.length) * 100) / 100
}

export function qaFindingsLogPath(projectDir: string): string {
  return join(projectDir, 'metrics', 'qa-findings.jsonl')
}

export async function appendQaFindingsLog(
  projectDir: string | undefined,
  entry: QaFindingLogEntry
): Promise<void> {
  if (!projectDir) {
    return
  }
  const filePath = qaFindingsLogPath(projectDir)
  await mkdir(dirname(filePath), { recursive: true })
  await appendFile(filePath, `${JSON.stringify(entry)}\n`, 'utf8').catch(() => {})
}

const RECURRING_QA_PATTERNS: readonly { pattern: RegExp; rule: string }[] = [
  {
    pattern: /out of frame|clipped|cropped|off[- ]?screen|keluar frame/i,
    rule: 'Keep all primary subject geometry safely inside the camera frustum with generous framing margin.'
  },
  {
    pattern: /subtitle|caption|contrast|lower[- ]?third|text overlap|kontras/i,
    rule: 'Keep focal objects clear of the lower-third caption zone and maintain strong background contrast behind subtitles.'
  },
  {
    pattern: /static|no motion|didn'?t move|not moving|frozen|diam/i,
    rule: 'Ensure at least one primary object component shows clear, high-delta physical motion during the beat.'
  },
  {
    pattern: /occlud|block|obscur|hidden|tertutup/i,
    rule: 'Avoid occluding the moving mechanism; adjust camera elevation or cutaway offset so the action stays unobstructed.'
  },
  {
    pattern: /beat|timing|early|late|desync|terlambat/i,
    rule: 'Align the peak physical action directly with the spoken cue timestamp and leave a readable settled pose after.'
  },
  {
    pattern: /float|disconnect|apart|flat 2d|side[- ]?view|sunk|terpisah|melayang|datar/i,
    rule: 'Connect all sub-parts cleanly via parent-child Groups, rest objects on y=0 with kit.fitPortrait, and use 3/4 perspective orbitCamera framing.'
  }
]

export async function summarizeRecurringQaRules(
  projectDir: string | undefined,
  minOccurrences = 2
): Promise<string[]> {
  if (!projectDir) {
    return []
  }
  const raw = await readFile(qaFindingsLogPath(projectDir), 'utf8').catch(() => null)
  if (!raw) {
    return []
  }
  const counts = new Map<string, number>()
  for (const line of raw.split(/\r?\n/)) {
    if (!line.trim()) {
      continue
    }
    try {
      const parsed = JSON.parse(line) as { findings?: { message?: string }[] }
      for (const finding of parsed.findings ?? []) {
        const message = finding.message ?? ''
        for (const { pattern, rule } of RECURRING_QA_PATTERNS) {
          if (pattern.test(message)) {
            counts.set(rule, (counts.get(rule) ?? 0) + 1)
          }
        }
      }
    } catch {
      continue
    }
  }
  return [...counts.entries()]
    .filter(([, count]) => count >= minOccurrences)
    .sort((left, right) => right[1] - left[1])
    .map(([rule]) => rule)
}
