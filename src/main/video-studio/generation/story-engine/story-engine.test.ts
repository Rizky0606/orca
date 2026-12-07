import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { researchMotion3dIdea } from '../motion3d-idea-research'
import type { Motion3dResearchContext } from '../motion3d-research-draft'
import { designProducerAnalogy, type AnalogyDesign } from './analogy-designer'
import { lintBeatScript, writeAndCritiqueBeatScript, type BeatScript } from './beat-script-engine'
import { computeTopicWeightedTotal, discoverAndScoreTopics } from './topic-discovery'
import { findTopicDuplicate, loadTopicHistory } from './topic-history'

const tempDirs: string[] = []

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

const sampleResearch: Motion3dResearchContext = {
  brief: 'Why charging cables fail at the connector',
  report: '# Metal Fatigue\n\nRepeated bending causes progressive micro-cracks.',
  outline: [],
  sources: [
    {
      id: 's1',
      url: 'https://en.wikipedia.org/wiki/Fatigue_(material)',
      title: 'Fatigue (material)',
      domain: 'en.wikipedia.org',
      snippet: 'Fatigue is progressive localized structural damage under cyclic loading.',
      accessedAt: 1_700_000_000_000,
      origin: 'general-chat-search',
      verificationStatus: 'verified',
      claimIds: [],
      qualityTier: 'high',
      qualityScore: 0.95
    },
    {
      id: 's2',
      url: 'https://www.britannica.com/science/copper',
      title: 'Copper wire stranding',
      domain: 'britannica.com',
      snippet:
        'Stranded copper conductors flex better, though individual strands still break over cycles.',
      accessedAt: 1_700_000_000_000,
      origin: 'general-chat-search',
      verificationStatus: 'verified',
      claimIds: [],
      qualityTier: 'high',
      qualityScore: 0.95
    }
  ],
  claims: [
    {
      id: 'c1',
      claim: 'Cyclic bending accumulates micro-cracks until fracture.',
      sourceId: 1,
      quote: 'progressive localized structural damage under cyclic loading',
      status: 'didukung'
    }
  ]
}

it('deduplicates reworded topics with Jaccard >= 0.6 and prevents two auto runs from picking the same topic', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'orca-topic-hist-'))
  tempDirs.push(dir)
  const historyPath = join(dir, 'topic-history.json')

  expect(
    findTopicDuplicate(
      {
        title: 'Kenapa kabel charger cepat putus di ujung',
        coreConcept: 'kelelahan material akibat tekukan berulang'
      },
      [
        {
          title: 'Kenapa kabel charger cepat rusak di ujungnya',
          coreConcept: 'kelelahan material akibat tekukan berulang',
          date: '2026-12-05',
          status: 'used'
        }
      ]
    )
  ).toBe('Kenapa kabel charger cepat rusak di ujungnya')

  expect(
    computeTopicWeightedTotal({
      curiosity: 8,
      visualizable: 9,
      analogy: 8,
      novelty: 7,
      verifiable: 9,
      clarity: 9
    })
  ).toBe(82.5)

  const candidates = [
    {
      id: 'c1',
      title: 'Kenapa kabel charger cepat rusak di ujungnya',
      coreConcept: 'kelelahan material akibat tekukan berulang',
      domain: 'fisika',
      curiosityHook: 'Bukan tarikan keras yang memutus kabel',
      everydayObject: 'klip kertas',
      query: 'cable metal fatigue cyclic bending'
    },
    {
      id: 'c2',
      title: 'Kenapa termos tetap panas berjam-jam',
      coreConcept: 'ruang hampa menghentikan konduksi dan konveksi panas',
      domain: 'fisika',
      curiosityHook: 'Dinding kosong justru menahan panas paling kuat',
      everydayObject: 'dua gelas bersarang dengan celah kosong',
      query: 'vacuum flask heat transfer conduction convection'
    }
  ]

  const mockRequest = async (role: string) => {
    if (role === 'topic-scout') {
      return JSON.stringify({ candidates })
    }
    if (role === 'idea-scorer') {
      return JSON.stringify({
        scored: [
          {
            id: 'r1-c1',
            scores: {
              curiosity: 9,
              visualizable: 9,
              analogy: 9,
              novelty: 8,
              verifiable: 9,
              clarity: 9
            },
            reason: 'Clear everyday fatigue mechanism.',
            duplicateOf: null
          },
          {
            id: 'r1-c2',
            scores: {
              curiosity: 8,
              visualizable: 9,
              analogy: 8,
              novelty: 8,
              verifiable: 9,
              clarity: 8
            },
            reason: 'Vacuum gap is easy to show in 3D.',
            duplicateOf: null
          }
        ]
      })
    }
    return JSON.stringify({
      claims: [
        {
          id: 'c1',
          claim: 'Verified physical fact',
          sourceId: 1,
          quote: 'Verified excerpt',
          status: 'didukung'
        }
      ]
    })
  }

  const mockSearch = async (input: { sessionId: string; query: string }) => ({
    query: input.query,
    providerUsed: 'duckduckgo' as const,
    fallbackUsed: false,
    warnings: [],
    sources: [
      {
        id: `src-${input.query}`,
        sessionId: input.sessionId,
        query: input.query,
        url: 'https://en.wikipedia.org/wiki/Physics',
        title: 'Physics Reference',
        domain: 'en.wikipedia.org',
        snippet: 'Verified excerpt explaining the physical mechanism clearly.',
        provider: 'duckduckgo' as const,
        origin: 'web-search' as const,
        fetchedAt: 1_700_000_000_000
      }
    ]
  })

  const video1 = await researchMotion3dIdea(
    'v1',
    { mode: 'auto', theme: 'sains benda sehari-hari' },
    mockRequest,
    new AbortController().signal,
    { historyPath, searchRunner: mockSearch }
  )
  const video2 = await researchMotion3dIdea(
    'v2',
    { mode: 'auto', theme: 'sains benda sehari-hari' },
    mockRequest,
    new AbortController().signal,
    { historyPath, searchRunner: mockSearch }
  )

  expect(video1.brief).toContain('kabel charger')
  expect(video2.brief).toContain('termos')
  expect(video1.brief).not.toBe(video2.brief)

  const stored = await loadTopicHistory(historyPath)
  expect(stored.entries.map((entry) => entry.status)).toEqual(['used', 'used'])
})

it('runs a second scout round when all round-1 candidates score below 70', async () => {
  let scoutCalls = 0
  const result = await discoverAndScoreTopics({
    idea: { mode: 'auto', theme: 'everyday math' },
    history: [],
    themes: ['everyday math'],
    signal: new AbortController().signal,
    request: async (role) => {
      if (role === 'topic-scout') {
        scoutCalls += 1
        return JSON.stringify({
          candidates: [
            {
              id: 'c1',
              title: scoutCalls === 1 ? 'Weak abstract topic' : 'Why manholes are round',
              coreConcept:
                scoutCalls === 1 ? 'abstract formula' : 'constant width prevents falling through',
              domain: 'math',
              curiosityHook: 'A square cover can fall inside its own hole',
              everydayObject: 'round lid and square lid',
              query: 'why manhole covers are round constant width'
            }
          ]
        })
      }
      return JSON.stringify({
        scored: [
          {
            id: scoutCalls === 1 ? 'r1-c1' : 'r2-c1',
            scores:
              scoutCalls === 1
                ? {
                    curiosity: 4,
                    visualizable: 4,
                    analogy: 4,
                    novelty: 5,
                    verifiable: 6,
                    clarity: 5
                  }
                : {
                    curiosity: 9,
                    visualizable: 9,
                    analogy: 8,
                    novelty: 8,
                    verifiable: 9,
                    clarity: 9
                  },
            reason: scoutCalls === 1 ? 'Hard to visualize.' : 'Classic physical proof.',
            duplicateOf: null
          }
        ]
      })
    }
  })
  expect(scoutCalls).toBe(2)
  expect(result.artifact.selectedId).toBe('r2-c1')
  expect(result.rankedPassing[0]?.total).toBeGreaterThanOrEqual(70)
})

it('rejects unsourced or unbuildable analogies and accepts a simplified grounded analogy', async () => {
  let designerCalls = 0
  const design = await designProducerAnalogy({
    title: 'Cable fatigue',
    research: sampleResearch,
    signal: new AbortController().signal,
    request: async (role) => {
      if (role === 'analogy-designer') {
        designerCalls += 1
        return JSON.stringify({
          schemaVersion: 1,
          concept: 'kelelahan material',
          coreIdea: 'Tekukan berulang menumpuk retak sampai patah.',
          misconception: 'Kabel putus karena satu tarikan keras.',
          analogy: {
            object: designerCalls === 1 ? 'jembatan gantung penuh baut' : 'klip kertas',
            setting: 'meja kerja',
            whyItWorks: 'Ditekuk bolak-balik, klip patah di titik yang sama.'
          },
          mapping: [
            {
              conceptPart: 'siklus tekukan',
              analogyPart: 'tekukan klip bolak-balik',
              sourceId: 1,
              visualAction: 'klip ditekuk 5 kali hingga retak membesar'
            }
          ],
          breakPoints: [
            {
              limit: 'Klip hanya satu batang, sedangkan kabel berisi banyak serat tembaga.',
              correction: 'Serat tembaga pada kabel putus satu per satu.',
              sourceId: 2
            }
          ],
          revealLine: 'Yang merusak bukan kerasnya tarikan, tapi banyaknya tekukan.'
        })
      }
      return JSON.stringify(
        designerCalls === 1
          ? { buildable: false, estimatedComponents: 48, reason: 'Too many tiny bolts.' }
          : { buildable: true, estimatedComponents: 8, reason: 'Simple bent cylinder segments.' }
      )
    }
  })
  expect(designerCalls).toBe(2)
  expect(design.analogy.object).toBe('klip kertas')
  expect(design.buildability?.buildable).toBe(true)
})

it('rejects weak/cliché scripts at critic gate and accepts revised script that passes threshold', async () => {
  const analogy: AnalogyDesign = {
    schemaVersion: 1,
    concept: 'kelelahan material',
    coreIdea: 'Tekukan kecil yang berulang menumpuk kerusakan.',
    misconception: 'Kabel rusak karena satu tarikan keras.',
    analogy: {
      object: 'klip kertas',
      setting: 'meja kerja',
      whyItWorks: 'Retak menumpuk di lipatan.'
    },
    mapping: [
      {
        conceptPart: 'siklus tekukan',
        analogyPart: 'tekukan klip bolak-balik',
        sourceId: 1,
        visualAction: 'klip ditekuk lima kali sampai patah'
      }
    ],
    breakPoints: [
      {
        limit: 'Kabel punya banyak serat tembaga, bukan satu batang.',
        correction: 'Serat tembaga putus satu per satu.',
        sourceId: 2
      }
    ],
    revealLine: 'Bukan kerasnya tarikan, tapi banyaknya tekukan.'
  }

  const badScript: BeatScript = {
    schemaVersion: 1,
    style: 'detektif',
    language: 'id',
    beats: [
      {
        beat: 'hook',
        targetSeconds: 5,
        line: 'Tahukah kamu kenapa kabel cepat rusak?',
        mappingRef: null
      },
      {
        beat: 'closing',
        targetSeconds: 4,
        line: 'Jangan lupa like dan subscribe!',
        mappingRef: null
      }
    ]
  }
  const lint = lintBeatScript(badScript, analogy, 2)
  expect(lint.length).toBeGreaterThanOrEqual(3)

  const disclaimerScript: BeatScript = {
    schemaVersion: 1,
    style: 'detektif',
    language: 'id',
    beats: [
      {
        beat: 'hook',
        targetSeconds: 3,
        line: 'Kenapa kabel putus di ujung?',
        mappingRef: null
      },
      {
        beat: 'mechanism',
        targetSeconds: 8,
        line: 'Kutipan yang tersedia belum memberi jawabannya soal retak mikro.',
        mappingRef: 0
      },
      {
        beat: 'payoff',
        targetSeconds: 6,
        line: 'Available excerpts do not explain the exact threshold.',
        mappingRef: 0
      }
    ]
  }
  const disclaimerFindings = lintBeatScript(disclaimerScript, analogy, 2).filter(
    (finding) =>
      finding.criterion === 'spokenNaturalness' &&
      finding.issue.toLowerCase().includes('meta-source disclaimer')
  )
  expect(disclaimerFindings).toHaveLength(2)

  let writerCalls = 0
  const result = await writeAndCritiqueBeatScript({
    title: 'Kenapa kabel cepat rusak',
    targetSeconds: 45,
    language: 'id',
    analogy,
    research: sampleResearch,
    signal: new AbortController().signal,
    request: async (role) => {
      if (role === 'script-writer') {
        writerCalls += 1
        return JSON.stringify(
          writerCalls === 1
            ? badScript
            : {
                schemaVersion: 1,
                style: 'detektif',
                language: 'id',
                beats: [
                  {
                    beat: 'hook',
                    targetSeconds: 3,
                    line: 'Kabelmu tidak putus karena ditarik. Lalu karena apa?',
                    mappingRef: null,
                    sourceIds: [1]
                  },
                  {
                    beat: 'setup',
                    targetSeconds: 8,
                    line: 'Bayangkan klip kertas di meja kerjamu.',
                    mappingRef: 0,
                    sourceIds: [1]
                  },
                  {
                    beat: 'mechanism',
                    targetSeconds: 15,
                    line: 'Setiap tekukan menambah retak mikro di titik yang sama.',
                    mappingRef: 0,
                    sourceIds: [1]
                  },
                  {
                    beat: 'twist',
                    targetSeconds: 8,
                    line: 'Bedanya, kabel berisi banyak serat tembaga yang putus satu per satu.',
                    mappingRef: null,
                    sourceIds: [2]
                  },
                  {
                    beat: 'payoff',
                    targetSeconds: 6,
                    line: 'Yang merusak bukan kerasnya tarikan, tapi banyaknya tekukan.',
                    mappingRef: 0,
                    sourceIds: [1]
                  }
                ]
              }
        )
      }
      return JSON.stringify(
        writerCalls === 1
          ? {
              scores: {
                hook: 4,
                analogyClarity: 5,
                sourceFidelity: 6,
                rhythmVariety: 4,
                spokenNaturalness: 5,
                visualLegibility: 5
              },
              findings: [
                {
                  criterion: 'hook',
                  quote: badScript.beats[0]!.line,
                  issue: 'Cliché opener',
                  suggestion: 'Ask a sharp contradiction.'
                }
              ]
            }
          : {
              scores: {
                hook: 9,
                analogyClarity: 9,
                sourceFidelity: 9,
                rhythmVariety: 8,
                spokenNaturalness: 9,
                visualLegibility: 8
              },
              findings: []
            }
      )
    }
  })

  expect(writerCalls).toBe(2)
  expect(result.rounds).toBe(2)
  expect(result.review.passed).toBe(true)
  expect(result.review.average).toBeGreaterThanOrEqual(7.5)

  // Always failing script throws video_studio_auto_3d_script_rejected after max revisions.
  await expect(
    writeAndCritiqueBeatScript({
      title: 'Weak script',
      targetSeconds: 30,
      language: 'id',
      analogy,
      research: sampleResearch,
      signal: new AbortController().signal,
      maxRevisions: 1,
      request: async (role) =>
        role === 'script-writer'
          ? JSON.stringify(badScript)
          : JSON.stringify({
              scores: {
                hook: 4,
                analogyClarity: 4,
                sourceFidelity: 5,
                rhythmVariety: 4,
                spokenNaturalness: 5,
                visualLegibility: 5
              },
              findings: [
                {
                  criterion: 'hook',
                  quote: badScript.beats[0]!.line,
                  issue: 'Still weak',
                  suggestion: 'Rewrite'
                }
              ]
            })
    })
  ).rejects.toThrow('video_studio_auto_3d_script_rejected')
})
