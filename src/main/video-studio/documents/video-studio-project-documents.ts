import {
  VideoStudioAddStoryboardFrameParams,
  VideoStudioDeleteResearchSourceParams,
  VideoStudioDeleteStoryboardFrameParams,
  VideoStudioPatchStoryboardFrameParams,
  VideoStudioReorderStoryboardFramesParams,
  VideoStudioUpdateProjectBriefParams,
  VideoStudioUpdateProjectScriptParams,
  VideoStudioUpsertResearchSourceParams,
  type VideoStudioAddStoryboardFrameResult,
  type VideoStudioDeleteResearchSourceResult,
  type VideoStudioDeleteStoryboardFrameResult,
  type VideoStudioGetProjectDocumentsResult,
  type VideoStudioPatchStoryboardFrameResult,
  type VideoStudioReorderStoryboardFramesResult,
  type VideoStudioSynthesizeNarrationParams,
  type VideoStudioUpdateProjectBriefResult,
  type VideoStudioUpdateProjectScriptResult,
  type VideoStudioUpdateAudioMixParams,
  type VideoStudioUpdateVoiceProfileParams,
  type VideoStudioUpsertResearchSourceResult
} from '../../../shared/video-studio/video-studio-document-rpc-contract'
import type { StoryboardDocument } from '../../../shared/video-studio/video-studio-storyboard-contract'
import {
  DEFAULT_VIDEO_STUDIO_VOICE,
  VIDEO_STUDIO_TTS_TEXT_LIMIT
} from '../../../shared/video-studio/video-studio-voice-profile'
import { synthesizeKokoroNarration } from '../engines/kokoro-narration'
import { computeProjectInputFingerprint } from '../engines/project-input-fingerprint'
import type { VideoEngineProcessDeps } from '../engines/video-render-engine'
import { resolveVideoStudioProjectDir } from '../video-studio-composition-paths'
import { VideoStudioLockCoordinator } from '../video-studio-locks'
import {
  VideoStudioTransactionCoordinator,
  type TransactionFileOperation
} from '../video-studio-transactions'
import type { VideoStudioTrustStore } from '../video-studio-trust-store'
import { sha256Bytes, VIDEO_STUDIO_FILE_CONFLICT_ERROR } from '../video-studio-tx-journal'
import { parseDurationSeconds } from './composition-html-inspector'
import {
  assertExpectedRevision,
  commitBriefUpdate,
  commitResearchSourceDelete,
  commitResearchSourceUpsert,
  commitScriptUpdate,
  parseSourcesJson,
  readContainedDisk
} from './project-research-documents'
import {
  applyAddStoryboardFrame,
  applyDeleteStoryboardFrame,
  applyPatchStoryboardFrame,
  applyReorderStoryboardFrames
} from './storyboard-frame-mutations'
import { updateStoryboardAudioMixMarkdown } from './storyboard-markdown-serializer'
import {
  detectLineEnding,
  formatStoryboardMarkdown,
  parseStoryboardMarkdown,
  splitYamlFrontmatter
} from './video-studio-markdown-sync'

const TRACKED_DOCUMENT_PATHS = [
  'BRIEF.md',
  'STORYBOARD.md',
  'SCRIPT.md',
  'references/sources.json',
  'references/research-notes.md',
  'frame.md',
  'DESIGN.md',
  'MOTION.md',
  'styles/style-profile.json',
  'assets/asset-registry.json'
] as const

/** Manages project documents (`BRIEF.md`, `STORYBOARD.md`, `SCRIPT.md`, research sources) via TX + optimistic locks. */
export class VideoStudioProjectDocumentsStore {
  constructor(
    private readonly profileDir: string,
    private readonly locks = new VideoStudioLockCoordinator(),
    private readonly tx = new VideoStudioTransactionCoordinator(locks),
    private readonly trustStore?: VideoStudioTrustStore
  ) {}

  async getProjectDocuments(projectId: string): Promise<VideoStudioGetProjectDocumentsResult> {
    const projectDir = resolveVideoStudioProjectDir(this.profileDir, projectId)
    const revisions: Record<string, string> = {}
    const contents = new Map<string, string>()

    await Promise.all(
      TRACKED_DOCUMENT_PATHS.map(async (relPath) => {
        const disk = await readContainedDisk(projectDir, relPath)
        if (disk.exists && disk.bytes && disk.sha256) {
          revisions[relPath] = disk.sha256
          contents.set(relPath, disk.bytes.toString('utf8'))
        }
      })
    )

    const briefMarkdown = contents.get('BRIEF.md') ?? ''
    const storyboardMarkdown = contents.get('STORYBOARD.md') ?? ''
    const trustRecord = this.trustStore
      ? await this.trustStore.getTrustRecord(projectId, projectDir)
      : null
    const live = await computeProjectInputFingerprint(projectDir).catch(() => null)
    const trustMatchesLive =
      Boolean(trustRecord && live) &&
      trustRecord!.inputFingerprint.toLowerCase() === live!.inputFingerprint.toLowerCase()

    return {
      briefMarkdown,
      briefFrontmatter: briefMarkdown ? splitYamlFrontmatter(briefMarkdown).frontmatter : {},
      storyboard: storyboardMarkdown ? parseStoryboardMarkdown(storyboardMarkdown) : null,
      storyboardMarkdown,
      scriptMarkdown: contents.get('SCRIPT.md') ?? '',
      researchSources: parseSourcesJson(contents.get('references/sources.json') ?? null),
      researchNotesMarkdown: contents.get('references/research-notes.md') ?? '',
      revisions,
      trustState: trustMatchesLive ? trustRecord!.trustState : 'unapproved',
      ...(trustRecord ? { approvedInputFingerprint: trustRecord.inputFingerprint } : {}),
      ...(live ? { currentInputFingerprint: live.inputFingerprint } : {})
    }
  }

  async updateProjectBrief(
    params: VideoStudioUpdateProjectBriefParams
  ): Promise<VideoStudioUpdateProjectBriefResult> {
    const parsed = VideoStudioUpdateProjectBriefParams.parse(params)
    return this.locks.withProjectLock(parsed.projectId, () =>
      commitBriefUpdate(
        this.tx,
        resolveVideoStudioProjectDir(this.profileDir, parsed.projectId),
        parsed.projectId,
        parsed
      )
    )
  }

  async updateProjectScript(
    params: VideoStudioUpdateProjectScriptParams
  ): Promise<VideoStudioUpdateProjectScriptResult> {
    const parsed = VideoStudioUpdateProjectScriptParams.parse(params)
    return this.locks.withProjectLock(parsed.projectId, () =>
      commitScriptUpdate(
        this.tx,
        resolveVideoStudioProjectDir(this.profileDir, parsed.projectId),
        parsed.projectId,
        parsed
      )
    )
  }

  async upsertResearchSource(
    params: VideoStudioUpsertResearchSourceParams
  ): Promise<VideoStudioUpsertResearchSourceResult> {
    const parsed = VideoStudioUpsertResearchSourceParams.parse(params)
    return this.locks.withProjectLock(parsed.projectId, () =>
      commitResearchSourceUpsert(
        this.tx,
        resolveVideoStudioProjectDir(this.profileDir, parsed.projectId),
        parsed.projectId,
        parsed.source,
        parsed.expectedRevision
      )
    )
  }

  async deleteResearchSource(
    params: VideoStudioDeleteResearchSourceParams
  ): Promise<VideoStudioDeleteResearchSourceResult> {
    const parsed = VideoStudioDeleteResearchSourceParams.parse(params)
    return this.locks.withProjectLock(parsed.projectId, () =>
      commitResearchSourceDelete(
        this.tx,
        resolveVideoStudioProjectDir(this.profileDir, parsed.projectId),
        parsed.projectId,
        parsed.sourceId,
        parsed.expectedRevision
      )
    )
  }

  async addStoryboardFrame(
    params: VideoStudioAddStoryboardFrameParams
  ): Promise<VideoStudioAddStoryboardFrameResult> {
    const parsed = VideoStudioAddStoryboardFrameParams.parse(params)
    return this.mutateStoryboard(parsed.projectId, parsed.expectedRevision, (doc) =>
      applyAddStoryboardFrame(doc, parsed.frame, parsed.insertAtIndex)
    )
  }

  async patchStoryboardFrame(
    params: VideoStudioPatchStoryboardFrameParams
  ): Promise<VideoStudioPatchStoryboardFrameResult> {
    const parsed = VideoStudioPatchStoryboardFrameParams.parse(params)
    return this.mutateStoryboard(parsed.projectId, parsed.expectedRevision, (doc) =>
      applyPatchStoryboardFrame(doc, parsed.sceneId, parsed.patch)
    )
  }

  async deleteStoryboardFrame(
    params: VideoStudioDeleteStoryboardFrameParams
  ): Promise<VideoStudioDeleteStoryboardFrameResult> {
    const parsed = VideoStudioDeleteStoryboardFrameParams.parse(params)
    return this.mutateStoryboard(parsed.projectId, parsed.expectedRevision, (doc) =>
      applyDeleteStoryboardFrame(doc, parsed.sceneId)
    )
  }

  async reorderStoryboardFrames(
    params: VideoStudioReorderStoryboardFramesParams
  ): Promise<VideoStudioReorderStoryboardFramesResult> {
    const parsed = VideoStudioReorderStoryboardFramesParams.parse(params)
    return this.mutateStoryboard(parsed.projectId, parsed.expectedRevision, (doc) =>
      applyReorderStoryboardFrames(doc, parsed.sceneIds)
    )
  }

  updateVoiceProfile({
    projectId,
    voiceProfile,
    expectedRevision
  }: VideoStudioUpdateVoiceProfileParams) {
    return this.mutateStoryboard(projectId, expectedRevision, (doc) => ({
      storyboard: { ...doc, frontmatter: { ...doc.frontmatter, voiceProfile } },
      result: { voiceProfile }
    }))
  }

  updateAudioMix({ projectId, audioMix, expectedRevision }: VideoStudioUpdateAudioMixParams) {
    return this.commitStoryboard(projectId, expectedRevision, (raw) => {
      const content = updateStoryboardAudioMixMarkdown(raw, audioMix)
      return { content, result: { audioMix, storyboard: parseStoryboardMarkdown(content) } }
    })
  }

  async synthesizeNarration(
    { projectId, sceneId, expectedRevision }: VideoStudioSynthesizeNarrationParams,
    deps: VideoEngineProcessDeps
  ): Promise<VideoStudioPatchStoryboardFrameResult> {
    const projectDir = resolveVideoStudioProjectDir(this.profileDir, projectId)
    const disk = await readContainedDisk(projectDir, 'STORYBOARD.md')
    assertExpectedRevision(disk.sha256, expectedRevision)
    if (!disk.bytes || !disk.sha256) {
      throw new Error('video_studio_scene_not_found')
    }
    const doc = parseStoryboardMarkdown(disk.bytes.toString('utf8'))
    const frame = doc.frames.find((candidate) => candidate.sceneId === sceneId)
    if (!frame) {
      throw new Error('video_studio_scene_not_found')
    }
    if (frame.engine !== 'hyperframes') {
      throw new Error('video_studio_engine_unavailable')
    }
    const text = frame.voiceover?.trim()
    const duration = parseDurationSeconds(frame.duration)
    if (!text || text.length > VIDEO_STUDIO_TTS_TEXT_LIMIT || !duration) {
      throw new Error('video_studio_tts_invalid_scene')
    }
    if (doc.frontmatter.extra?.voice_profile !== undefined) {
      throw new Error('video_studio_voice_profile_invalid')
    }
    const profile = doc.frontmatter.voiceProfile ?? DEFAULT_VIDEO_STUDIO_VOICE
    const wav = await synthesizeKokoroNarration(deps, { text, duration }, profile)
    const hash = sha256Bytes(wav)
    const relativePath = `assets/audio/generated/${hash}.wav`
    const existing = await readContainedDisk(projectDir, relativePath)
    if (existing.exists && existing.sha256 !== hash) {
      throw new Error(VIDEO_STUDIO_FILE_CONFLICT_ERROR)
    }
    return this.mutateStoryboard(
      projectId,
      disk.sha256,
      (current) => applyPatchStoryboardFrame(current, sceneId, { voiceoverFile: relativePath }),
      [{ relativePath, content: wav, expectedSha256: existing.sha256 }]
    )
  }

  private mutateStoryboard<T extends Record<string, unknown>>(
    projectId: string,
    expectedRevision: string | undefined,
    apply: (doc: StoryboardDocument) => { storyboard: StoryboardDocument; result: T },
    additionalFiles: readonly TransactionFileOperation[] = []
  ): Promise<T & { storyboard: StoryboardDocument; revision: string }> {
    return this.commitStoryboard(
      projectId,
      expectedRevision,
      (raw) => {
        const { storyboard, result } = apply(parseStoryboardMarkdown(raw))
        const content = formatStoryboardMarkdown(storyboard, { eol: detectLineEnding(raw) })
        return { content, result: { ...result, storyboard } }
      },
      additionalFiles
    )
  }

  private commitStoryboard<T extends Record<string, unknown>>(
    projectId: string,
    expectedRevision: string | undefined,
    update: (raw: string) => { content: string; result: T },
    additionalFiles: readonly TransactionFileOperation[] = []
  ): Promise<T & { revision: string }> {
    return this.locks.withProjectLock(projectId, async () => {
      const projectDir = resolveVideoStudioProjectDir(this.profileDir, projectId)
      const disk = await readContainedDisk(projectDir, 'STORYBOARD.md')
      assertExpectedRevision(disk.sha256, expectedRevision)
      const { content, result } = update(disk.bytes?.toString('utf8') ?? '')
      const txRes = await this.tx.runProjectTransaction({
        projectDir,
        projectId,
        operations: [
          ...additionalFiles,
          { relativePath: 'STORYBOARD.md', content, expectedSha256: disk.sha256 }
        ]
      })
      return { ...result, revision: txRes.revisions['STORYBOARD.md']! }
    })
  }
}
