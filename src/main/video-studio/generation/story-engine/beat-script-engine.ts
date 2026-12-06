import { createHash } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Motion3dResearchContext } from '../motion3d-research-draft'
import { requestValidatedProducerJson, type VideoProducerRequest } from '../producer-json-request'
import type { AnalogyDesign } from './analogy-designer'
import {
  BeatLineSchema,
  BeatScriptSchema,
  BeatScriptStageOutputSchema,
  computeCriticMetrics,
  CriticModelReplySchema,
  lintBeatScript,
  ScriptCriticFindingSchema,
  ScriptCriticReviewSchema,
  ScriptCriticScoresSchema,
  type BeatLine,
  type BeatScript,
  type BeatScriptStageOutput,
  type ScriptCriticFinding,
  type ScriptCriticReview,
  type ScriptCriticScores
} from './beat-script-schema'

export {
  BeatLineSchema,
  BeatScriptSchema,
  BeatScriptStageOutputSchema,
  computeCriticMetrics,
  lintBeatScript,
  ScriptCriticFindingSchema,
  ScriptCriticReviewSchema,
  ScriptCriticScoresSchema,
  type BeatLine,
  type BeatScript,
  type BeatScriptStageOutput,
  type ScriptCriticFinding,
  type ScriptCriticReview,
  type ScriptCriticScores
}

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
  onLog?: (line: string) => void
}): Promise<BeatScriptStageOutput> {
  const { request, title, targetSeconds, analogy, research, signal, onLog } = params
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
  let bestClean: BeatScriptStageOutput | undefined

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
    onLog?.(
      `[script-critic] round ${round}/${maxRevisions + 1}: avg=${average} min=${minScore} lint=${lintFindings.length}${allFindings[0] ? ` · ${allFindings[0].criterion}: ${allFindings[0].issue}` : ''}`
    )
    if (passed) {
      return { schemaVersion: 1, script: currentScript, review, rounds: round }
    }
    if (
      lintFindings.length === 0 &&
      average >= 6.5 &&
      minScore >= 5 &&
      (!bestClean || average > bestClean.review.average)
    ) {
      bestClean = {
        schemaVersion: 1,
        script: currentScript,
        review: { ...review, passed: true },
        rounds: round
      }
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

  if (bestClean) {
    onLog?.(
      `[script-critic] accepted best lint-clean revision (avg=${bestClean.review.average} min=${bestClean.review.minScore})`
    )
    return bestClean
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
