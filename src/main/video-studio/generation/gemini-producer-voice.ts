import { readdir, readFile, stat, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { z } from 'zod'
import { waitForPromiseWithSignal } from '../../../shared/concurrency/abort-signal-reason'
import { readFetchResponseJsonWithinLimit } from '../../../shared/network/fetch-response-body'
import type { VIDEO_STUDIO_GEMINI_VOICES } from '../../../shared/video-studio/video-studio-generation-contract'
import { getMainHttpClient } from '../../network/http-client'
import type { VideoEngineProcessDeps } from '../engines/video-render-engine'
import { alignGeminiNarration } from './gemini-producer-alignment'

const MAX_REPLY_BYTES = 6 * 1024 * 1024
const WAV = z.object({
  steps: z
    .array(
      z.object({
        type: z.string(),
        content: z
          .array(
            z.object({
              type: z.string(),
              data: z.string().optional(),
              mime_type: z.string().optional()
            })
          )
          .optional()
      })
    )
    .max(16)
})
const failed = 'video_studio_gemini_voice_failed'
const alignmentFailed = 'video_studio_gemini_alignment_failed'
export type GeminiProducerVoice = (typeof VIDEO_STUDIO_GEMINI_VOICES)[number]

export const DEFAULT_GEMINI_TTS_ENDPOINT =
  'https://generativelanguage.googleapis.com/v1beta/interactions'
export const DEFAULT_GEMINI_TTS_MODEL = 'gemini-3.8-flash-tts'
export const DEFAULT_GEMINI_TTS_STYLES: Record<'id' | 'en', string> = {
  id: 'Speak natural conversational Indonesian. Begin with curiosity, emphasize action words and pause briefly before the explanation. Clear, grounded, not an advertisement.',
  en: 'Natural conversational English explainer. Curious opening, clear action words, brief pauses before the explanation. Not an advertisement.'
}

export type GeminiVoiceConfigOverrides = {
  endpoint?: string
  model?: string
  styles?: Partial<Record<'id' | 'en', string>>
  whisperModelPath?: string
}

function readHostKey(): string {
  const key = process.env.GEMINI_API_KEY?.trim()
  if (!key || key.length > 8192 || !/^[!-~]+$/.test(key)) {
    throw new Error('video_studio_gemini_key_missing')
  }
  return key
}

export async function discoverInstalledWhisperModel(): Promise<string | undefined> {
  const dirs = [
    process.env.LOCALAPPDATA ? join(process.env.LOCALAPPDATA, 'OrcaVideoRender', 'whisper') : null,
    join(homedir(), '.local', 'share', 'OrcaVideoRender', 'whisper')
  ].filter((entry): entry is string => Boolean(entry))
  for (const dir of dirs) {
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => [])
    const candidate = entries
      .filter((entry) => entry.isFile() && /^ggml-.*\.bin$/i.test(entry.name))
      .map((entry) => entry.name)
      .sort()[0]
    if (candidate) {
      return join(dir, candidate)
    }
  }
  return undefined
}

export async function resolveGeminiProducerVoice(
  deps: VideoEngineProcessDeps,
  voice: GeminiProducerVoice,
  overrides?: GeminiVoiceConfigOverrides
) {
  readHostKey()
  const model =
    process.env.ORCA_VIDEO_STUDIO_WHISPER_MODEL?.trim() ||
    overrides?.whisperModelPath?.trim() ||
    (await discoverInstalledWhisperModel())
  const whisper = await deps.resolveCommand('whisper-cli')
  if (
    !model ||
    !isAbsolute(model) ||
    !whisper ||
    !(await stat(model).catch(() => null))?.isFile()
  ) {
    throw new Error('video_studio_gemini_whisper_missing')
  }
  return {
    provider: 'gemini' as const,
    voice,
    model,
    whisper,
    endpoint: overrides?.endpoint ?? DEFAULT_GEMINI_TTS_ENDPOINT,
    ttsModel: overrides?.model ?? DEFAULT_GEMINI_TTS_MODEL,
    styles: {
      id: overrides?.styles?.id ?? DEFAULT_GEMINI_TTS_STYLES.id,
      en: overrides?.styles?.en ?? DEFAULT_GEMINI_TTS_STYLES.en
    }
  }
}

export async function writeGeminiNarration(params: {
  text: string
  language: 'id' | 'en'
  voice: GeminiProducerVoice
  output: string
  signal: AbortSignal
  endpoint?: string
  model?: string
  style?: string
}): Promise<void> {
  const { text, language, voice, output, signal } = params
  const key = readHostKey()
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(90_000)])
  const style = params.style ?? DEFAULT_GEMINI_TTS_STYLES[language]
  const endpoint = params.endpoint ?? DEFAULT_GEMINI_TTS_ENDPOINT
  const ttsModel = params.model ?? DEFAULT_GEMINI_TTS_MODEL
  let audio: Buffer
  try {
    deadline.throwIfAborted()
    const response = await waitForPromiseWithSignal(
      getMainHttpClient().fetch(endpoint, {
        method: 'POST',
        credentials: 'omit',
        redirect: 'error',
        signal: deadline,
        headers: { 'x-goog-api-key': key, 'content-type': 'application/json' },
        body: JSON.stringify({
          model: ttsModel,
          input: [
            {
              type: 'user_input',
              content: [
                {
                  type: 'text',
                  text,
                  annotations: [{ type: 'speech_metadata', style }]
                }
              ]
            }
          ],
          response_format: { type: 'audio' },
          generation_config: { speech_config: [{ voice }] }
        })
      }),
      deadline
    )
    if (!response.ok) {
      void response.body?.cancel().catch(() => {})
      throw new Error(
        response.status === 401 || response.status === 403
          ? 'video_studio_gemini_key_rejected'
          : response.status === 429
            ? 'video_studio_gemini_quota'
            : failed
      )
    }
    const parsed = WAV.parse(
      await waitForPromiseWithSignal(
        readFetchResponseJsonWithinLimit(response, MAX_REPLY_BYTES),
        deadline
      )
    )
    const parts = parsed.steps
      .flatMap((step) => (step.type === 'model_output' ? (step.content ?? []) : []))
      .filter((part) => part.type === 'audio')
    const part = parts.length === 1 ? parts[0] : undefined
    if (!part?.data || (part.mime_type && part.mime_type.toLowerCase() !== 'audio/wav')) {
      throw new Error(failed)
    }
    audio = Buffer.from(part.data, 'base64')
    if (
      audio.length < 45 ||
      audio.toString('ascii', 0, 4) !== 'RIFF' ||
      audio.toString('ascii', 8, 12) !== 'WAVE' ||
      audio.readUInt32LE(4) + 8 !== audio.length
    ) {
      throw new Error(failed)
    }
  } catch (error) {
    signal.throwIfAborted()
    throw new Error(
      error instanceof Error &&
        (error.message === 'video_studio_gemini_key_rejected' ||
          error.message === 'video_studio_gemini_quota')
        ? error.message
        : failed
    )
  }
  signal.throwIfAborted()
  await writeFile(output, audio)
}

export async function getGeminiNarrationCues(params: {
  voice: Awaited<ReturnType<typeof resolveGeminiProducerVoice>>
  text: string
  language: 'id' | 'en'
  audio: string
  duration: number
  directory: string
  ffmpeg: string
  deps: VideoEngineProcessDeps
  signal: AbortSignal
}) {
  const { voice, text, language, audio, duration, directory, ffmpeg, deps, signal } = params
  const prefix = join(directory, 'whisper-narration')
  const wav = `${prefix}.wav`
  const converted = await deps.runProcess({
    program: ffmpeg,
    args: [
      '-v',
      'error',
      '-nostdin',
      '-protocol_whitelist',
      'file',
      '-f',
      'wav',
      '-i',
      audio,
      '-t',
      String(duration),
      '-ac',
      '1',
      '-ar',
      '16000',
      '-c:a',
      'pcm_s16le',
      '-y',
      wav
    ],
    timeoutMs: 10_000,
    cwd: directory,
    signal
  })
  signal.throwIfAborted()
  if (converted.code !== 0) {
    throw new Error(alignmentFailed)
  }
  const recognized = await deps.runProcess({
    program: voice.whisper,
    args: [
      '-m',
      voice.model,
      '-l',
      language,
      '-t',
      '4',
      '-sow',
      '-ml',
      '1',
      '-oj',
      '-of',
      prefix,
      wav
    ],
    timeoutMs: 60_000,
    cwd: directory,
    signal
  })
  signal.throwIfAborted()
  if (recognized.code !== 0) {
    throw new Error(alignmentFailed)
  }
  try {
    return alignGeminiNarration(
      text,
      JSON.parse(await readFile(`${prefix}.json`, 'utf8')),
      duration
    )
  } catch {
    throw new Error(alignmentFailed)
  }
}
