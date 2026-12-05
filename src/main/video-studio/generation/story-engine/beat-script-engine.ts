import { createHash } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import * as z from 'zod'
import { StoryBeatTypeSchema } from '../../../../shared/video-studio/video-studio-generation-contract'
import type { Motion3dResearchContext } from '../motion3d-research-draft'
import { requestValidatedProducerJson, type VideoProducerRequest } from '../producer-json-request'
import type { AnalogyDesign } from './analogy-designer'

export const STORY_STYLE_POOL = [
  'detektif',
  'perbandingan-dua-benda',
  'bagaimana-kalau',
  'percobaan-berskala',
  'bongkar-mitos',
  'misteri-harian'
] as const

export const SCRIPT_CRITIC_MIN_AVERAGE = 7.5
export const SCRIPT_CRITIC_MIN_CRITERION = 6
export const SCRIPT_CRITIC_MAX_REVISIONS = 2

export const BeatLineSchema = z.strictObject({
  beat: StoryBeatTypeSchema,
  targetSeconds: z.number().min(1).max(30),
  line: z.string().trim().min(1).max(250),
  mappingRef: z.number().int().nonnegative().nullable(),
  sourceIds: z.array(z.number().int().min(1)).max(6).optional()
})

export const BeatScriptSchema = z.strictObject({
  schemaVersion: z.literal(1).default(1),
  style: z.string().trim().min(1).max(64),
  language: z.enum(['id', 'en']),
  beats: z.array(BeatLineSchema).min(2).max(20)
})

const CriticScore = z.number().min(0).max(10)

export const ScriptCriticScoresSchema = z.strictObject({
  hook: CriticScore,
  analogyClarity: CriticScore,
  sourceFidelity: CriticScore,
  rhythmVariety: CriticScore,
  spokenNaturalness: CriticScore,
  visualLegibility: CriticScore
})

export const ScriptCriticFindingSchema = z.strictObject({
  criterion: z.string().trim().min(1).max(64),
  quote: z.string().trim().min(1).max(250),
  issue: z.string().trim().min(1).max(280),
  suggestion: z.string().trim().min(1).max(280)
})

const CriticModelReplySchema = z.strictObject({
  scores: ScriptCriticScoresSchema,
  findings: z.array(ScriptCriticFindingSchema).max(16)
})

export const ScriptCriticReviewSchema = z.strictObject({
  scores: ScriptCriticScoresSchema,
  average: z.number().min(0).max(10),
  minScore: z.number().min(0).max(10),
  passed: z.boolean(),
  findings: z.array(ScriptCriticFindingSchema).max(24)
})

export const BeatScriptStageOutputSchema = z.strictObject({
  schemaVersion: z.literal(1).default(1),
  script: BeatScriptSchema,
  review: ScriptCriticReviewSchema,
  rounds: z.number().int().min(1).max(5)
})

export type BeatLine = z.infer<typeof BeatLineSchema>
export type BeatScript = z.infer<typeof BeatScriptSchema>
export type ScriptCriticScores = z.infer<typeof ScriptCriticScoresSchema>
export type ScriptCriticFinding = z.infer<typeof ScriptCriticFindingSchema>
export type ScriptCriticReview = z.infer<typeof ScriptCriticReviewSchema>
export type BeatScriptStageOutput = z.infer<typeof BeatScriptStageOutputSchema>

const CLICHE_OPENER_PATTERNS = [
  /^tahukah (kamu|anda)/i,
  /^pernahkah (kamu|anda)/i,
  /^did you know/i,
  /^have you ever wondered/i,
  /^in today'?s video/i,
  /^hari ini kita akan membahas/i
]

const GENERIC_CTA_PATTERNS = [
  /(jangan lupa|don'?t forget to)\s+(like|subscribe|follow|share)/i,
  /smash that like/i,
  /like,?\s*comment,?\s*(and|dan)\s*subscribe/i
]

export function selectStoryStyle(seed: string): (typeof STORY_STYLE_POOL)[number] {
  const hash = createHash('sha256').update(seed).digest()
  return STORY_STYLE_POOL[hash[0]! % STORY_STYLE_POOL.length]!
}

export function inferScriptLanguage(text: string): 'id' | 'en' {
  const lower = text.toLowerCase()
  if (/\bin indonesian\b|\bbahasa indonesia\b/.test(lower)) {
    return 'id'
  }
  if (/\bin english\b|\bbahasa inggris\b/.test(lower)) {
    return 'en'
  }
  const idMarkers = lower.match(
    /\b(kenapa|mengapa|bagaimana|yang|tidak|dengan|untuk|karena|benda|sehari|dalam|adalah|bisa)\b/g
  )
  return (idMarkers?.length ?? 0) >= 2 ? 'id' : 'en'
}

export function computeCriticMetrics(scores: ScriptCriticScores): {
  average: number
  minScore: number
} {
  const values = Object.values(scores)
  const average = Math.round((values.reduce((sum, n) => sum + n, 0) / values.length) * 100) / 100
  const minScore = Math.min(...values)
  return { average, minScore }
}

export function lintBeatScript(
  script: BeatScript,
  analogy: AnalogyDesign,
  sourceCount: number
): ScriptCriticFinding[] {
  const findings: ScriptCriticFinding[] = []
  const firstBeat = script.beats[0]
  if (firstBeat) {
    if (firstBeat.beat === 'hook' && firstBeat.targetSeconds > 3) {
      findings.push({
        criterion: 'hook',
        quote: firstBeat.line,
        issue: `Hook targetSeconds (${firstBeat.targetSeconds}s) exceeds 3 seconds.`,
        suggestion: 'Trim the opening hook to land within 3 seconds.'
      })
    }
    if (CLICHE_OPENER_PATTERNS.some((pattern) => pattern.test(firstBeat.line.trim()))) {
      findings.push({
        criterion: 'rhythmVariety',
        quote: firstBeat.line,
        issue: 'Opening uses a banned stock cliché opener.',
        suggestion: 'Start directly with a sharp question or concrete contradiction.'
      })
    }
  }
  const lastBeat = script.beats.at(-1)
  if (lastBeat && GENERIC_CTA_PATTERNS.some((pattern) => pattern.test(lastBeat.line))) {
    findings.push({
      criterion: 'spokenNaturalness',
      quote: lastBeat.line,
      issue: 'Closing contains a generic call-to-action.',
      suggestion: 'End cleanly on the conceptual payoff or a memorable visual image.'
    })
  }
  let hasMappedBeat = false
  for (const [index, beat] of script.beats.entries()) {
    if (beat.mappingRef !== null) {
      hasMappedBeat = true
      if (beat.mappingRef < 0 || beat.mappingRef >= analogy.mapping.length) {
        findings.push({
          criterion: 'analogyClarity',
          quote: beat.line,
          issue: `Beat ${index + 1} references invalid mappingRef=${beat.mappingRef}.`,
          suggestion: `Use mappingRef between 0 and ${analogy.mapping.length - 1}, or null.`
        })
      }
    }
    if (beat.sourceIds?.some((id) => id < 1 || id > sourceCount)) {
      findings.push({
        criterion: 'sourceFidelity',
        quote: beat.line,
        issue: `Beat ${index + 1} cites a sourceId outside 1..${sourceCount}.`,
        suggestion: `Cite only supplied source IDs from 1 to ${sourceCount}.`
      })
    }
  }
  if (!hasMappedBeat) {
    findings.push({
      criterion: 'analogyClarity',
      quote: script.beats[0]?.line ?? '',
      issue: 'No beat references an entry from analogy.mapping.',
      suggestion: 'Tie setup/mechanism beats explicitly to analogy mapping indices.'
    })
  }
  return findings
}

export async function writeAndCritiqueBeatScript(params: {
  request: VideoProducerRequest
  title: string
  targetSeconds: number
  language?: 'id' | 'en'
  style?: string
  analogy: AnalogyDesign
  research: Motion3dResearchContext
  signal: AbortSignal
  maxRevisions?: number
}): Promise<BeatScriptStageOutput> {
  const { request, title, targetSeconds, analogy, research, signal } = params
  const language = params.language ?? inferScriptLanguage(`${title} ${research.brief}`)
  const style = params.style ?? selectStoryStyle(`${title}:${analogy.concept}`)
  const maxRevisions = params.maxRevisions ?? SCRIPT_CRITIC_MAX_REVISIONS
  const sources = research.sources.slice(0, 12).map(({ title: sTitle, snippet }, i) => ({
    id: i + 1,
    title: sTitle,
    excerpt: snippet?.slice(0, 700) ?? ''
  }))

  let currentScript: BeatScript | undefined
  let previousFindings: ScriptCriticFinding[] = []

  for (let round = 1; round <= maxRevisions + 1; round += 1) {
    signal.throwIfAborted()
    currentScript = await requestValidatedProducerJson({
      request,
      role: 'script-writer',
      schema: BeatScriptSchema,
      signal,
      prompt: [
        'Write a beat-by-beat spoken narration script grounded in the supplied analogy and verified sources.',
        'Return JSON: { "schemaVersion": 1, "style": string, "language": "id" | "en", "beats": [{ "beat": "hook"|"misconception"|"setup"|"mechanism"|"twist"|"payoff"|"closing", "targetSeconds": number, "line": string (<=250 chars), "mappingRef": integer|null, "sourceIds": [integer] }] }.',
        `Requested language: "${language}". Narrative style: "${style}". Target total duration: ~${Math.min(180, Math.max(15, targetSeconds))}s (for >60s videos, use 10-16 brisk 5-7s micro-beats; up to 20 beats max).`,
        'Hook MUST be <= 4 seconds, open with a concrete curiosity question ("Kenapa...", "Mengapa...", or "Bagaimana..." in Indonesian; "Why..." / "How..." in English), and close with "Mari kita cari tahu!" (in Indonesian) as the bridge into the analogy. Include a "twist" beat stating the analogy breakPoint and correction.',
        'Avoid stock openers ("Tahukah kamu...", "Did you know..."), generic CTAs ("like & subscribe"), symmetric triplets, and empty superlatives. Spell out numbers naturally.',
        previousFindings.length
          ? `Revise the previous draft to resolve EVERY critic finding:\n${JSON.stringify({ previousScript: currentScript, findings: previousFindings })}`
          : '',
        JSON.stringify({
          title,
          analogy,
          sources,
          ...(research.claims?.length ? { claims: research.claims.slice(0, 20) } : {})
        })
      ]
        .filter(Boolean)
        .join('\n')
    })

    const lintFindings = lintBeatScript(currentScript, analogy, sources.length)
    const criticReply = await requestValidatedProducerJson({
      request,
      role: 'script-critic',
      schema: CriticModelReplySchema,
      signal,
      prompt: [
        'Evaluate the beat script strictly on 6 criteria (0-10): hook, analogyClarity, sourceFidelity, rhythmVariety, spokenNaturalness, visualLegibility.',
        'For every criterion under 7, add a specific finding quoting the exact line and proposing the smallest concrete fix.',
        'Return JSON: { "scores": { "hook", "analogyClarity", "sourceFidelity", "rhythmVariety", "spokenNaturalness", "visualLegibility" }, "findings": [{ "criterion", "quote", "issue", "suggestion" }] }.',
        JSON.stringify({
          script: currentScript,
          analogy,
          sources,
          ...(research.claims?.length ? { claims: research.claims.slice(0, 20) } : {}),
          ...(lintFindings.length ? { ruleViolations: lintFindings } : {})
        })
      ].join('\n')
    })

    const { average, minScore } = computeCriticMetrics(criticReply.scores)
    const allFindings = [...lintFindings, ...criticReply.findings]
    const passed =
      average >= SCRIPT_CRITIC_MIN_AVERAGE &&
      minScore >= SCRIPT_CRITIC_MIN_CRITERION &&
      lintFindings.length === 0

    const review: ScriptCriticReview = {
      scores: criticReply.scores,
      average,
      minScore,
      passed,
      findings: allFindings
    }
    if (passed) {
      return { schemaVersion: 1, script: currentScript, review, rounds: round }
    }
    previousFindings = allFindings.length
      ? allFindings
      : [
          {
            criterion: 'overall',
            quote: currentScript.beats[0]?.line ?? '',
            issue: `Script scored average ${average} (min ${minScore}), below gate (${SCRIPT_CRITIC_MIN_AVERAGE} avg, ${SCRIPT_CRITIC_MIN_CRITERION} min).`,
            suggestion:
              'Sharpen the hook, clarify the physical analogy action, and tighten spoken phrasing.'
          }
        ]
  }

  throw new Error('video_studio_auto_3d_script_rejected')
}

export async function writeBeatScriptArtifact(
  directory: string,
  output: BeatScriptStageOutput
): Promise<void> {
  await mkdir(join(directory, 'references'), { recursive: true })
  await writeFile(
    join(directory, 'references', 'beats.json'),
    `${JSON.stringify(output, null, 2)}\n`,
    'utf8'
  )
}
