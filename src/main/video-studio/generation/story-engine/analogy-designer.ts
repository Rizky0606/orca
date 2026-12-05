import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import * as z from 'zod'
import { GENERATED_VIDEO_ASSET_GUIDE } from '../motion3d-assets'
import type { Motion3dResearchContext } from '../motion3d-research-draft'
import { requestValidatedProducerJson, type VideoProducerRequest } from '../producer-json-request'

export const MAX_ANALOGY_COMPONENTS = 32

export const AnalogyMappingEntrySchema = z.strictObject({
  conceptPart: z.string().trim().min(1).max(160),
  analogyPart: z.string().trim().min(1).max(160),
  sourceId: z.number().int().min(1),
  visualAction: z.string().trim().min(1).max(240)
})

export const AnalogyBreakPointSchema = z.strictObject({
  limit: z.string().trim().min(1).max(240),
  correction: z.string().trim().min(1).max(240),
  sourceId: z.number().int().min(1)
})

export const AnalogyBuildabilitySchema = z.strictObject({
  buildable: z.boolean(),
  estimatedComponents: z.number().int().min(1).max(64),
  reason: z.string().trim().min(1).max(240)
})

export const AnalogyDesignSchema = z.strictObject({
  schemaVersion: z.literal(1).default(1),
  concept: z.string().trim().min(1).max(140),
  coreIdea: z.string().trim().min(1).max(280),
  misconception: z.string().trim().min(1).max(240),
  analogy: z.strictObject({
    object: z.string().trim().min(1).max(120),
    setting: z.string().trim().min(1).max(120),
    whyItWorks: z.string().trim().min(1).max(280)
  }),
  mapping: z.array(AnalogyMappingEntrySchema).min(1).max(12),
  breakPoints: z.array(AnalogyBreakPointSchema).min(1).max(6),
  revealLine: z.string().trim().min(1).max(240),
  buildability: AnalogyBuildabilitySchema.optional()
})

export type AnalogyMappingEntry = z.infer<typeof AnalogyMappingEntrySchema>
export type AnalogyBreakPoint = z.infer<typeof AnalogyBreakPointSchema>
export type AnalogyBuildability = z.infer<typeof AnalogyBuildabilitySchema>
export type AnalogyDesign = z.infer<typeof AnalogyDesignSchema>

export function validateAnalogyDesign(design: AnalogyDesign, sourceCount: number): string[] {
  const issues: string[] = []
  if (design.mapping.length === 0) {
    issues.push('Analogy must map at least one concept part.')
  }
  if (design.breakPoints.length === 0) {
    issues.push('Analogy must include at least one breakPoint.')
  }
  for (const [index, item] of design.mapping.entries()) {
    if (item.sourceId < 1 || item.sourceId > sourceCount) {
      issues.push(`mapping[${index}].sourceId=${item.sourceId} is outside 1..${sourceCount}.`)
    }
  }
  for (const [index, bp] of design.breakPoints.entries()) {
    if (bp.sourceId < 1 || bp.sourceId > sourceCount) {
      issues.push(`breakPoints[${index}].sourceId=${bp.sourceId} is outside 1..${sourceCount}.`)
    }
  }
  if (
    design.buildability &&
    (!design.buildability.buildable ||
      design.buildability.estimatedComponents > MAX_ANALOGY_COMPONENTS)
  ) {
    issues.push(
      `Analogy object exceeds procedural buildability (${design.buildability.estimatedComponents}/${MAX_ANALOGY_COMPONENTS} components).`
    )
  }
  return issues
}

async function checkAnalogyBuildability(params: {
  request: VideoProducerRequest
  design: AnalogyDesign
  signal: AbortSignal
}): Promise<AnalogyBuildability> {
  const { request, design, signal } = params
  return requestValidatedProducerJson({
    request,
    role: 'asset-artist',
    schema: AnalogyBuildabilitySchema,
    signal,
    maxRetries: 1,
    prompt: [
      'Check if this analogy object and its moving parts can be built procedurally within the component limit (<= 32 components per asset) using only the supported shapes.',
      GENERATED_VIDEO_ASSET_GUIDE,
      'Return JSON: { "buildable": boolean, "estimatedComponents": integer, "reason": "..." }.',
      JSON.stringify({
        object: design.analogy.object,
        setting: design.analogy.setting,
        actions: design.mapping.map((item) => item.visualAction)
      })
    ].join('\n')
  })
}

export async function designProducerAnalogy(params: {
  request: VideoProducerRequest
  title: string
  research: Motion3dResearchContext
  signal: AbortSignal
  skipBuildabilityCheck?: boolean
}): Promise<AnalogyDesign> {
  const { request, title, research, signal, skipBuildabilityCheck } = params
  const sources = research.sources
    .slice(0, 12)
    .map(({ title: sTitle, snippet, qualityTier }, i) => ({
      id: i + 1,
      title: sTitle,
      excerpt: snippet?.slice(0, 750) ?? '',
      qualityTier
    }))
  if (!sources.length) {
    throw new Error('video_studio_auto_3d_research_failed')
  }

  const shapePrompt =
    'Return JSON: { "schemaVersion": 1, "concept", "coreIdea", "misconception", "analogy": { "object", "setting", "whyItWorks" }, "mapping": [{ "conceptPart", "analogyPart", "sourceId", "visualAction" }], "breakPoints": [{ "limit", "correction", "sourceId" }], "revealLine" }.'

  let feedback: string | undefined
  for (let attempt = 0; attempt < 2; attempt += 1) {
    signal.throwIfAborted()
    const draft = await requestValidatedProducerJson({
      request,
      role: 'analogy-designer',
      schema: AnalogyDesignSchema,
      signal,
      prompt: [
        shapePrompt,
        'Design one concrete everyday physical analogy that explains the verified concept visually.',
        `Every mapping entry and breakPoint MUST cite a valid sourceId between 1 and ${sources.length}.`,
        'Include at least 1 breakPoint explaining where the analogy stops being true and its verified correction.',
        'Choose an analogy object simple enough to build procedurally from <= 32 basic shapes (box, sphere, cylinder, sheet).',
        feedback ? `Previous analogy failed validation; fix this issue: ${feedback}` : '',
        JSON.stringify({
          title,
          brief: research.brief.slice(0, 4000),
          report: research.report.slice(0, 3000),
          sources,
          ...(research.claims?.length ? { claims: research.claims.slice(0, 20) } : {})
        })
      ]
        .filter(Boolean)
        .join('\n')
    })

    const sourceIssues = validateAnalogyDesign(draft, sources.length)
    if (sourceIssues.length > 0) {
      feedback = sourceIssues.join(' ')
      continue
    }

    if (skipBuildabilityCheck) {
      return draft
    }

    let buildability: AnalogyBuildability | undefined
    try {
      buildability = await checkAnalogyBuildability({ request, design: draft, signal })
    } catch (error) {
      signal.throwIfAborted()
      void error
    }

    if (
      buildability &&
      (!buildability.buildable || buildability.estimatedComponents > MAX_ANALOGY_COMPONENTS)
    ) {
      feedback = `Object "${draft.analogy.object}" is too complex (${buildability.estimatedComponents} components: ${buildability.reason}). Pick a simpler physical object buildable in <= ${MAX_ANALOGY_COMPONENTS} components.`
      continue
    }

    return buildability ? { ...draft, buildability } : draft
  }

  throw new Error('video_studio_auto_3d_plan_invalid')
}

export async function writeAnalogyDesignArtifact(
  directory: string,
  design: AnalogyDesign
): Promise<void> {
  await mkdir(join(directory, 'references'), { recursive: true })
  await writeFile(
    join(directory, 'references', 'analogy.json'),
    `${JSON.stringify(design, null, 2)}\n`,
    'utf8'
  )
}
