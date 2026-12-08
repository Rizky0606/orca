import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import * as z from 'zod'
import {
  VIDEO_PRODUCTION_ROLES,
  videoProductionInstructions
} from '../../bots/bot-template-skills/video-production'
import { RepairProviderHttpError, type RepairModel } from '../repair/video-studio-repair-provider'
import {
  createMotion3dModelRequest,
  Motion3dModelsConfigSchema,
  resolveMotion3dRoleModel
} from './motion3d-model-client'
import {
  formatVideoProducerRolePrompt,
  parseProducerJson,
  requestValidatedProducerJson,
  type VideoProducerRole
} from './video-producer-planning'

const tempDirs: string[] = []

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

const baseModel: RepairModel = {
  id: 'default-model',
  endpoint: 'http://127.0.0.1:8080/v1/chat/completions',
  inputUsdPerMillion: 0,
  outputUsdPerMillion: 0
}

it('keeps VideoProducerRole aligned with VIDEO_PRODUCTION_ROLES and sends identical role instructions', async () => {
  const roles = Object.keys(VIDEO_PRODUCTION_ROLES) as VideoProducerRole[]
  expect(roles).toEqual([
    'topic-scout',
    'idea-scorer',
    'research',
    'analogy-designer',
    'script-writer',
    'script-critic',
    'director',
    'fact-check',
    'asset-artist',
    'animator',
    'editor',
    'revision'
  ])

  const capturedPrompts: string[] = []
  const request = createMotion3dModelRequest({
    defaultModel: baseModel,
    requestImpl: async (_model, prompt) => {
      capturedPrompts.push(prompt)
      return { text: '{}', usage: { inputTokens: 10, outputTokens: 2 } }
    }
  })

  await request('director', 'Build a 3D storyboard', new AbortController().signal)
  const expected = formatVideoProducerRolePrompt('director', 'Build a 3D storyboard')
  expect(capturedPrompts[0]).toBe(expected)
  expect(capturedPrompts[0]).toContain(videoProductionInstructions('director'))
})

it('retries malformed or schema-invalid JSON with zod feedback and succeeds on recovery', async () => {
  const schema = z.strictObject({ title: z.string().min(3), count: z.number().int().min(1) })
  const prompts: string[] = []
  const replies = [
    'not-json',
    JSON.stringify({ title: 'ok', count: 0 }),
    JSON.stringify({ title: 'Valid Title', count: 2 })
  ]

  const result = await requestValidatedProducerJson({
    role: 'director',
    prompt: 'Return title and count',
    schema,
    signal: new AbortController().signal,
    request: async (_role, prompt) => {
      prompts.push(prompt)
      return replies.shift()!
    }
  })

  expect(result).toEqual({ title: 'Valid Title', count: 2 })
  expect(prompts).toHaveLength(3)
  expect(prompts[1]).toContain('Previous JSON reply failed validation')
  expect(prompts[2]).toContain('title')
})

it('resolves per-role model overrides, retries 429 with Retry-After, and logs LLM call metrics', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'orca-llm-client-'))
  tempDirs.push(dir)
  const metricsPath = join(dir, 'metrics', 'llm-calls.jsonl')

  const config = Motion3dModelsConfigSchema.parse({
    schemaVersion: 1,
    roles: {
      director: { model: 'strong-director-model', maxTokens: 8192, temperature: 0.4 }
    }
  })
  const resolved = resolveMotion3dRoleModel('director', baseModel, config)
  expect(resolved.model.id).toBe('strong-director-model')
  expect(resolved.maxTokens).toBe(8192)
  expect(resolved.temperature).toBe(0.4)

  const sleepCalls: number[] = []
  let attempts = 0
  const request = createMotion3dModelRequest({
    defaultModel: baseModel,
    modelsConfig: config,
    metricsPath,
    sleep: async (ms) => {
      sleepCalls.push(ms)
    },
    requestImpl: async (model, _prompt, _maxTokens, _signal, opts) => {
      attempts += 1
      expect(model.id).toBe('strong-director-model')
      expect(opts?.temperature).toBe(0.4)
      if (attempts === 1) {
        throw new RepairProviderHttpError(429, 2500)
      }
      return { text: '{"ok":true}', usage: { inputTokens: 120, outputTokens: 45 } }
    }
  })

  const text = await request('director', 'Plan video', new AbortController().signal)
  expect(text).toBe('{"ok":true}')
  expect(sleepCalls).toEqual([2500])

  const lines = (await readFile(metricsPath, 'utf8'))
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line))
  expect(lines).toHaveLength(2)
  expect(lines[0]).toMatchObject({
    role: 'director',
    model: 'strong-director-model',
    outcome: 'retry',
    attempt: 1
  })
  expect(lines[1]).toMatchObject({
    role: 'director',
    model: 'strong-director-model',
    outcome: 'ok',
    attempt: 2,
    inputTokens: 120,
    outputTokens: 45
  })
})

it('preserves same-id cross-provider fallback on 5xx and strips reasoning tags from JSON replies', async () => {
  const schema = z.strictObject({ ok: z.boolean(), note: z.string() })
  expect(parseProducerJson(schema, '<think>plan</think>\n{"ok":true,"note":"```keep```"}')).toEqual(
    {
      ok: true,
      note: '```keep```'
    }
  )

  const endpointsHit: string[] = []
  const request = createMotion3dModelRequest({
    defaultModel: baseModel,
    fallbackModels: [{ ...baseModel, endpoint: 'http://127.0.0.1:9090/v1/chat/completions' }],
    sleep: async () => {},
    requestImpl: async (model) => {
      endpointsHit.push(model.endpoint)
      if (endpointsHit.length === 1) {
        throw new RepairProviderHttpError(503)
      }
      return {
        text: '<think>reasoning</think>\n```json\n{"ok":true,"note":"fallback"}\n```',
        usage: { inputTokens: 10, outputTokens: 5 }
      }
    }
  })

  const result = await requestValidatedProducerJson({
    role: 'analogy-designer',
    prompt: 'Return json',
    schema,
    signal: new AbortController().signal,
    request
  })
  expect(result).toEqual({ ok: true, note: 'fallback' })
  expect(endpointsHit).toEqual([
    'http://127.0.0.1:8080/v1/chat/completions',
    'http://127.0.0.1:9090/v1/chat/completions'
  ])
})

it('retries a failed scene revision on its configured endpoint without switching models', async () => {
  let retry = false
  const request = createMotion3dModelRequest({
    defaultModel: baseModel,
    fallbackModels: [{ ...baseModel, id: 'backup' }],
    sleep: async () => {},
    requestImpl: async (model) => {
      if (!retry) {
        retry = true
        throw new RepairProviderHttpError(503)
      }
      return { text: model.id, usage: { inputTokens: 0, outputTokens: 0 } }
    }
  })
  expect(await request('revision', 'Repair the wheel motion', new AbortController().signal)).toBe(
    baseModel.id
  )
})
