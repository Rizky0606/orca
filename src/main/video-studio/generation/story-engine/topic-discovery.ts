import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import * as z from 'zod'
import type { VideoStudioGeneration } from '../../../../shared/video-studio/video-studio-generation-contract'
import { requestValidatedProducerJson, type VideoProducerRequest } from '../producer-json-request'
import { findTopicDuplicate, type TopicHistoryEntry } from './topic-history'

export const TOPIC_PASS_THRESHOLD = 70

const ScoreValue = z.number().min(0).max(10)

export const TopicScoreBreakdownSchema = z.strictObject({
  curiosity: ScoreValue,
  visualizable: ScoreValue,
  analogy: ScoreValue,
  novelty: ScoreValue,
  verifiable: ScoreValue,
  clarity: ScoreValue
})

export const ScoredTopicCandidateSchema = z.strictObject({
  id: z.string().trim().min(1).max(32),
  title: z.string().trim().min(1).max(90),
  coreConcept: z.string().trim().min(1).max(280),
  domain: z.string().trim().min(1).max(64).optional(),
  everydayObject: z.string().trim().min(1).max(120).optional(),
  query: z.string().trim().min(1).max(240).optional(),
  scores: TopicScoreBreakdownSchema,
  total: z.number().min(0).max(100),
  reason: z.string().trim().min(1).max(400).optional(),
  duplicateOf: z.string().trim().min(1).max(120).nullable()
})

export const TopicSelectionArtifactSchema = z.strictObject({
  schemaVersion: z.literal(1).default(1),
  theme: z.string().trim().min(1).max(400),
  candidates: z.array(ScoredTopicCandidateSchema).min(1).max(40),
  selectedId: z.string().trim().min(1).max(32),
  query: z.string().trim().min(1).max(240),
  advisoryOnly: z.boolean().optional()
})

export type TopicScoreBreakdown = z.infer<typeof TopicScoreBreakdownSchema>
export type ScoredTopicCandidate = z.infer<typeof ScoredTopicCandidateSchema>
export type TopicSelectionArtifact = z.infer<typeof TopicSelectionArtifactSchema>

const ScoutCandidateSchema = z.strictObject({
  id: z.string().trim().min(1).max(32),
  title: z.string().trim().min(1).max(90),
  coreConcept: z.string().trim().min(1).max(280),
  domain: z.string().trim().min(1).max(64),
  curiosityHook: z.string().trim().min(1).max(240),
  everydayObject: z.string().trim().min(1).max(120),
  query: z.string().trim().min(1).max(240)
})

const TopicScoutResponseSchema = z.strictObject({
  candidates: z.array(ScoutCandidateSchema).min(1).max(20)
})

const ScorerItemSchema = z.strictObject({
  id: z.string().trim().min(1).max(32),
  scores: TopicScoreBreakdownSchema,
  reason: z.string().trim().min(1).max(400),
  duplicateOf: z.string().trim().min(1).max(120).nullable()
})

const IdeaScorerResponseSchema = z.strictObject({
  scored: z.array(ScorerItemSchema).min(1).max(20)
})

const ManualQuerySchema = z.strictObject({
  title: z.string().trim().min(1).max(90),
  coreConcept: z.string().trim().min(1).max(280),
  query: z.string().trim().min(1).max(240)
})

export function computeTopicWeightedTotal(scores: TopicScoreBreakdown): number {
  const weighted =
    scores.curiosity * 2.5 +
    scores.visualizable * 2.5 +
    scores.analogy * 2 +
    scores.novelty * 1.5 +
    scores.verifiable * 1 +
    scores.clarity * 0.5
  return Math.round(weighted * 10) / 10
}

export async function discoverAndScoreTopics(params: {
  idea: NonNullable<VideoStudioGeneration['idea']>
  request: VideoProducerRequest
  history: readonly TopicHistoryEntry[]
  themes: readonly string[]
  signal: AbortSignal
  discoveryHints?: readonly { title: string; snippet: string }[]
}): Promise<{
  artifact: TopicSelectionArtifact
  rankedPassing: ScoredTopicCandidate[]
}> {
  const { idea, request, history, themes, signal, discoveryHints } = params
  const recentHistory = history.slice(-100).map(({ title, coreConcept, status }) => ({
    title,
    coreConcept,
    status
  }))

  if (idea.mode === 'manual') {
    const manualPlan = await requestValidatedProducerJson({
      request,
      role: 'research',
      schema: ManualQuerySchema,
      signal,
      prompt: [
        'Extract a concise title (<=90 chars), one-sentence coreConcept, and focused public web search query (<=240 chars) for this manual video idea.',
        'Retain the user topic faithfully and do not copy private details into the public query.',
        'Return JSON: { "title", "coreConcept", "query" }.',
        JSON.stringify({ idea: idea.text })
      ].join('\n')
    })
    const duplicateOf = findTopicDuplicate(manualPlan, history)
    let scores: TopicScoreBreakdown = {
      curiosity: 7,
      visualizable: 7,
      analogy: 7,
      novelty: duplicateOf ? 2 : 7,
      verifiable: 7,
      clarity: 7
    }
    let reason = 'Manual topic preserved; advisory evaluation completed.'
    try {
      const evalResult = await requestValidatedProducerJson({
        request,
        role: 'idea-scorer',
        schema: IdeaScorerResponseSchema,
        signal,
        maxRetries: 1,
        prompt: [
          'Score this manual video idea 0-10 on curiosity, visualizable, analogy, novelty, verifiable, clarity, with a short reason and duplicateOf (null or matching history title).',
          'Return JSON: { "scored": [{ "id": "manual-1", "scores": { "curiosity", "visualizable", "analogy", "novelty", "verifiable", "clarity" }, "reason", "duplicateOf" }] }.',
          JSON.stringify({
            candidates: [{ id: 'manual-1', ...manualPlan }],
            history: recentHistory
          })
        ].join('\n')
      })
      const scored = evalResult.scored[0]
      if (scored) {
        scores = scored.scores
        reason = scored.reason
      }
    } catch (error) {
      signal.throwIfAborted()
      void error
    }
    const candidate: ScoredTopicCandidate = {
      id: 'manual-1',
      title: manualPlan.title,
      coreConcept: manualPlan.coreConcept,
      query: manualPlan.query,
      scores,
      total: computeTopicWeightedTotal(scores),
      reason,
      duplicateOf
    }
    return {
      artifact: {
        schemaVersion: 1,
        theme: manualPlan.title,
        candidates: [candidate],
        selectedId: candidate.id,
        query: manualPlan.query,
        advisoryOnly: true
      },
      rankedPassing: [candidate]
    }
  }

  const activeTheme = idea.theme?.trim() || themes.join('; ')
  const allScored: ScoredTopicCandidate[] = []
  const seenTitles = new Set<string>(history.map((item) => item.title))

  for (let round = 0; round < 2; round += 1) {
    signal.throwIfAborted()
    const scouted = await requestValidatedProducerJson({
      request,
      role: 'topic-scout',
      schema: TopicScoutResponseSchema,
      signal,
      prompt: [
        round === 0
          ? 'Propose 5-6 distinct everyday science/engineering explainer topic candidates (everyday physics, biology, electronics, materials, energy, transportation, health) framed as curiosity questions ("Kenapa...", "Mengapa...", or "Bagaimana...") with concrete physical analogies that work brilliantly as a >1 minute (70-90s) 3D X-Ray explainer.'
          : 'Previous candidates scored below threshold. Propose 5 fresh, stronger curiosity-question candidates ("Kenapa...", "Mengapa...", or "Bagaimana...") with clearer physical analogies and higher curiosity gaps.',
        'Every candidate must include: id, title (<=90 chars, Indonesian curiosity question), coreConcept, domain, curiosityHook, everydayObject, query (2-5 concise ENGLISH scientific/encyclopedic keywords for Wikipedia & academic search, e.g. "shadow length sun angle geometry", NEVER an Indonesian sentence).',
        'Never repeat or lightly reword any entry in history or previouslyRejected.',
        'Return JSON: { "candidates": [...] }.',
        JSON.stringify({
          theme: activeTheme,
          channelThemes: themes,
          history: recentHistory,
          previouslyRejected: [...seenTitles].slice(-40),
          discoveryHints: discoveryHints?.slice(0, 6)
        })
      ].join('\n')
    })

    const deduped = scouted.candidates.map((cand, index) => {
      const id = `r${round + 1}-${cand.id || index + 1}`
      const localDup = findTopicDuplicate(cand, history)
      seenTitles.add(cand.title)
      return { ...cand, id, localDup }
    })

    const toScore = deduped.filter((cand) => !cand.localDup)
    const scorerMap = new Map<string, z.infer<typeof ScorerItemSchema>>()
    if (toScore.length > 0) {
      const evaluated = await requestValidatedProducerJson({
        request,
        role: 'idea-scorer',
        schema: IdeaScorerResponseSchema,
        signal,
        prompt: [
          'Score each candidate 0-10 on: curiosity, visualizable, analogy, novelty, verifiable, clarity.',
          'Provide one concise sentence in reason, and set duplicateOf to the matching history title if semantically duplicate, else null.',
          'Return JSON: { "scored": [{ "id", "scores": { "curiosity", "visualizable", "analogy", "novelty", "verifiable", "clarity" }, "reason", "duplicateOf" }] }.',
          JSON.stringify({
            candidates: toScore.map(
              ({ id, title, coreConcept, domain, everydayObject, curiosityHook }) => ({
                id,
                title,
                coreConcept,
                domain,
                everydayObject,
                curiosityHook
              })
            ),
            history: recentHistory
          })
        ].join('\n')
      })
      for (const item of evaluated.scored) {
        scorerMap.set(item.id, item)
      }
    }

    for (const cand of deduped) {
      const judged = scorerMap.get(cand.id)
      const duplicateOf = cand.localDup ?? judged?.duplicateOf ?? null
      const scores: TopicScoreBreakdown = judged?.scores ?? {
        curiosity: 0,
        visualizable: 0,
        analogy: 0,
        novelty: 0,
        verifiable: 0,
        clarity: 0
      }
      allScored.push({
        id: cand.id,
        title: cand.title,
        coreConcept: cand.coreConcept,
        domain: cand.domain,
        everydayObject: cand.everydayObject,
        query: cand.query,
        scores,
        total: duplicateOf ? 0 : computeTopicWeightedTotal(scores),
        reason: cand.localDup ? `Duplicate of "${cand.localDup}"` : judged?.reason,
        duplicateOf
      })
    }

    const passing = allScored
      .filter((item) => !item.duplicateOf && item.total >= TOPIC_PASS_THRESHOLD)
      .sort((a, b) => b.total - a.total)
    if (passing.length > 0) {
      const winner = passing[0]!
      return {
        artifact: {
          schemaVersion: 1,
          theme: activeTheme,
          candidates: allScored,
          selectedId: winner.id,
          query: winner.query ?? winner.title
        },
        rankedPassing: passing
      }
    }
  }

  const bestNovel = allScored.filter((item) => !item.duplicateOf).sort((a, b) => b.total - a.total)
  if (!bestNovel.length) {
    throw new Error('video_studio_auto_3d_research_failed')
  }
  const winner = bestNovel[0]!
  return {
    artifact: {
      schemaVersion: 1,
      theme: activeTheme,
      candidates: allScored,
      selectedId: winner.id,
      query: winner.query ?? winner.title
    },
    rankedPassing: bestNovel
  }
}

export async function writeTopicSelectionArtifact(
  directory: string,
  artifact: TopicSelectionArtifact
): Promise<void> {
  await mkdir(join(directory, 'references'), { recursive: true })
  await writeFile(
    join(directory, 'references', 'topic.json'),
    `${JSON.stringify(artifact, null, 2)}\n`,
    'utf8'
  )
}
