import * as z from 'zod'
import { StoryBeatTypeSchema } from '../../../../shared/video-studio/video-studio-generation-contract'
import type { AnalogyDesign } from './analogy-designer'

const CoercedSourceId = z.preprocess((value) => {
  if (typeof value === 'string') {
    const match = value.trim().match(/^(?:(?:s|src|source|ref|c|claim)[-_#:]?\s*)?(\d+)$/i)
    if (match) {
      return Number(match[1])
    }
  }
  return value
}, z.number().int().min(1))

export const BeatLineSchema = z.strictObject({
  beat: StoryBeatTypeSchema,
  targetSeconds: z.number().min(1).max(30),
  line: z.string().trim().min(1).max(250),
  mappingRef: z.number().int().nonnegative().nullable(),
  sourceIds: z.array(CoercedSourceId).max(6).optional()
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

export const CriticModelReplySchema = z.strictObject({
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

const META_DISCLAIMER_PATTERNS = [
  /kutipan (?:yang tersedia|ini) (?:tidak|belum)/i,
  /sumber (?:yang tersedia|ini) (?:tidak|belum) (?:merinci|menjelaskan|membuktikan)/i,
  /(?:available )?(?:excerpt|quote|source)s? (?:do|does) not (?:specify|explain|prove|detail)/i
]

export function computeCriticMetrics(scores: ScriptCriticScores): {
  average: number
  minScore: number
} {
  const values = Object.values(scores)
  return {
    average: Math.round((values.reduce((sum, n) => sum + n, 0) / values.length) * 100) / 100,
    minScore: Math.min(...values)
  }
}

export function lintBeatScript(
  script: BeatScript,
  analogy: AnalogyDesign,
  sourceCount: number
): ScriptCriticFinding[] {
  const findings: ScriptCriticFinding[] = []
  const add = (criterion: string, quote: string, issue: string, suggestion: string) =>
    findings.push({ criterion, quote, issue, suggestion })
  const firstBeat = script.beats[0]
  if (firstBeat) {
    if (firstBeat.beat === 'hook' && firstBeat.targetSeconds > 4) {
      add(
        'hook',
        firstBeat.line,
        `Hook targetSeconds (${firstBeat.targetSeconds}s) exceeds 4 seconds.`,
        'Trim the opening hook to land within 4 seconds.'
      )
    }
    if (CLICHE_OPENER_PATTERNS.some((pattern) => pattern.test(firstBeat.line.trim()))) {
      add(
        'rhythmVariety',
        firstBeat.line,
        'Opening uses a banned stock cliché opener.',
        'Start directly with a sharp question or concrete contradiction.'
      )
    }
  }
  const lastBeat = script.beats.at(-1)
  if (lastBeat && GENERIC_CTA_PATTERNS.some((pattern) => pattern.test(lastBeat.line))) {
    add(
      'spokenNaturalness',
      lastBeat.line,
      'Closing contains a generic call-to-action.',
      'End cleanly on the conceptual payoff or a memorable visual image.'
    )
  }
  let hasMappedBeat = false
  for (const [index, beat] of script.beats.entries()) {
    if (beat.mappingRef !== null) {
      hasMappedBeat = true
      if (beat.mappingRef < 0 || beat.mappingRef >= analogy.mapping.length) {
        add(
          'analogyClarity',
          beat.line,
          `Beat ${index + 1} references invalid mappingRef=${beat.mappingRef}.`,
          `Use mappingRef between 0 and ${analogy.mapping.length - 1}, or null.`
        )
      }
    }
    if (beat.sourceIds?.some((id) => id < 1 || id > sourceCount)) {
      add(
        'sourceFidelity',
        beat.line,
        `Beat ${index + 1} cites a sourceId outside 1..${sourceCount}.`,
        `Cite only supplied source IDs from 1 to ${sourceCount}.`
      )
    }
    if (META_DISCLAIMER_PATTERNS.some((pattern) => pattern.test(beat.line))) {
      add(
        'spokenNaturalness',
        beat.line,
        'Narration contains a meta-source disclaimer instead of explaining the mechanism.',
        'Explain the physical principle directly using the analogy and verified evidence.'
      )
    }
  }
  if (!hasMappedBeat) {
    add(
      'analogyClarity',
      script.beats[0]?.line ?? '',
      'No beat references an entry from analogy.mapping.',
      'Tie setup/mechanism beats explicitly to analogy mapping indices.'
    )
  }
  return findings
}
