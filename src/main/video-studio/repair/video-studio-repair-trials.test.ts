import { expect, it } from 'vitest'
import { parseStoryboardMarkdown } from '../documents/video-studio-markdown-sync'
import type { VideoStudioRenderReview } from '../../../shared/video-studio/video-studio-render-review'
import { runStoryboardRepairTrials } from './video-studio-repair-trials'

it('reserves the quote for a failed request with unknown usage before considering fallback', async () => {
  const storyboard = parseStoryboardMarkdown(
    '## Frame 1 - Opening\n\n- scene_id: opening\n- duration: 4s\n- assets: card:hero\n'
  )
  const baseline: VideoStudioRenderReview = {
    sampledSeconds: 4,
    findings: [{ code: 'static_segment', severity: 'warning', startSeconds: 0 }]
  }
  const primary = {
    id: 'primary',
    endpoint: 'http://127.0.0.1/chat/completions',
    inputUsdPerMillion: 0,
    outputUsdPerMillion: 1
  }
  const report = await runStoryboardRepairTrials({
    storyboard,
    baseline,
    targets: ['static_segment'],
    models: [primary, { ...primary, id: 'fallback' }],
    mode: 'repair',
    maxAttempts: 2,
    attemptsPerModel: 1,
    maxOutputTokens: 64,
    budgetMicros: 64,
    request: async () => {
      throw new Error('Connection lost after the provider accepted the request')
    },
    evaluate: async () => {
      throw new Error('There is no candidate to evaluate')
    }
  })
  expect(report.status).toBe('budget-limit')
  expect(report.accountedMicros).toBe(64)
  expect(report.attempts.map(({ modelId, status }) => [modelId, status])).toEqual([
    ['primary', 'provider-failed']
  ])
})
