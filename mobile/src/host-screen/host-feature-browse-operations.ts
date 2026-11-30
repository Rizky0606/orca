import * as z from 'zod'
import {
  GeneralChatListDeepResearchResult,
  type DeepResearchJob
} from '../../../src/shared/general-chat/general-chat-research-contract'
import type { VideoStudioProject } from '../../../src/shared/video-studio/video-studio-project'
import {
  VIDEO_STUDIO_SUBSCRIBE_JOBS_METHOD,
  VideoStudioCancelRenderResult,
  VideoStudioGetCompositionStateResult,
  VideoStudioJobsEventSchema,
  VideoStudioListProjectsResult,
  VideoStudioStartRenderResult,
  type VideoStudioJobsEvent
} from '../../../src/shared/video-studio/video-studio-rpc-contract'
import { VideoStudioGetProjectDocumentsResult } from '../../../src/shared/video-studio/video-studio-document-rpc-contract'
import { VideoStudioListProjectAssetsResult } from '../../../src/shared/video-studio/video-studio-asset-rpc-contract'
import {
  VideoStudioGetProjectStyleStateResult,
  VideoStudioListMotionPresetsResult
} from '../../../src/shared/video-studio/video-studio-style-rpc-contract'
import type { RpcMethodName } from '../../../src/shared/rpc-contract/rpc-params-catalog.generated'
import { bindDeferredRpcOperation, defineRpcOperation } from '../transport/rpc/rpc-operation'
import { rpcResultVariant } from '../transport/rpc/rpc-operation-result-reader'
import type { RpcClient } from '../transport/rpc/rpc-client-contract'
import { readGeneralChatHome, readGeneralChatTabs } from './host-general-chat-replies'

const generalChatHome = bindDeferredRpcOperation(
  defineRpcOperation({
    name: 'general-chat.home',
    method: 'generalChat.ensureHome',
    acceptance: 'require-result-or-throw-message',
    barrier: 'after-caller-barrier',
    read: rpcResultVariant('general-chat-home', z.unknown())
  })
)

const generalChatTabs = bindDeferredRpcOperation(
  defineRpcOperation({
    name: 'general-chat.tabs',
    method: 'session.tabs.list',
    acceptance: 'require-result-or-throw-message',
    barrier: 'after-caller-barrier',
    read: rpcResultVariant('general-chat-tabs', z.unknown())
  })
)

const generalChatResearchJobs = bindDeferredRpcOperation(
  defineRpcOperation({
    name: 'general-chat.deep-research',
    method: 'generalChat.listDeepResearch',
    acceptance: 'require-result-or-throw-message',
    barrier: 'after-caller-barrier',
    read: rpcResultVariant('general-chat-deep-research', GeneralChatListDeepResearchResult)
  })
)

const videoProjects = bindDeferredRpcOperation(
  defineRpcOperation({
    name: 'video-studio.projects',
    method: 'videoStudio.listProjects',
    acceptance: 'require-result-or-throw-message',
    barrier: 'after-caller-barrier',
    read: rpcResultVariant('video-studio-projects', VideoStudioListProjectsResult)
  })
)

const readOptions = { failWhenDisconnected: true } as const

function videoInspectorOperation<Method extends RpcMethodName, Result>(
  method: Method,
  schema: z.ZodType<Result>
) {
  return bindDeferredRpcOperation(
    defineRpcOperation({
      name: method,
      method,
      acceptance: 'require-result-or-throw-message',
      barrier: 'after-caller-barrier',
      read: rpcResultVariant(method, schema)
    })
  )
}

const videoDocuments = videoInspectorOperation(
  'videoStudio.getProjectDocuments',
  VideoStudioGetProjectDocumentsResult
)
const videoStyle = videoInspectorOperation(
  'videoStudio.getProjectStyleState',
  VideoStudioGetProjectStyleStateResult
)
const videoAssets = videoInspectorOperation(
  'videoStudio.listProjectAssets',
  VideoStudioListProjectAssetsResult
)
const videoMotion = videoInspectorOperation(
  'videoStudio.listMotionPresets',
  VideoStudioListMotionPresetsResult
)
const videoComposition = videoInspectorOperation(
  'videoStudio.getCompositionState',
  VideoStudioGetCompositionStateResult
)
const videoStartRender = videoInspectorOperation(
  'videoStudio.startRender',
  VideoStudioStartRenderResult
)
const videoCancelRender = videoInspectorOperation(
  'videoStudio.cancelRender',
  VideoStudioCancelRenderResult
)

export async function readHostVideoProject(
  client: RpcClient,
  project: Pick<VideoStudioProject, 'id' | 'engine'>,
  current: () => boolean
) {
  const projectId = project.id
  const [documents, style, assets, motion, composition] = await Promise.all([
    videoDocuments.request(client, { projectId }, readOptions),
    videoStyle.request(client, { projectId }, readOptions),
    videoAssets.request(client, { projectId }, readOptions),
    videoMotion.request(client, {}, readOptions),
    project.engine === 'hyperframes'
      ? videoComposition
          .request(client, { projectId }, readOptions)
          .then(videoComposition.interpret)
          .catch(() => null)
      : null
  ])
  if (!current()) {
    throw new Error('Host changed')
  }
  return {
    documents: videoDocuments.interpret(documents),
    style: videoStyle.interpret(style),
    assets: videoAssets.interpret(assets).assets,
    motion: videoMotion.interpret(motion).presets,
    composition
  }
}

export async function changeHostVideoRender(
  client: RpcClient,
  projectId: string,
  action: 'generate' | 'cancel',
  current: () => boolean
) {
  const assertCurrent = () => {
    if (!current()) {
      throw new Error('Host changed')
    }
  }
  const options = { ...readOptions, beforeSend: assertCurrent }
  const reply =
    action === 'generate'
      ? await videoStartRender.request(client, { projectId, generate3d: true }, options)
      : await videoCancelRender.request(client, { projectId }, options)
  assertCurrent()
  return action === 'generate'
    ? videoStartRender.interpret(reply)
    : videoCancelRender.interpret(reply)
}

type VideoJobsListener = (event: VideoStudioJobsEvent | null) => void
type VideoJobsFeed = {
  latest?: { event: VideoStudioJobsEvent; generation?: number }
  listeners: Set<VideoJobsListener>
}
const videoJobsFeeds = new WeakMap<RpcClient, VideoJobsFeed>()

// The host releases this stream on disconnect, so inspectors share one subscription per client.
export function watchHostVideoJobs(client: RpcClient, listener: VideoJobsListener): () => void {
  const existing = videoJobsFeeds.get(client)
  if (existing) {
    existing.listeners.add(listener)
    if (existing.latest && existing.latest.generation === client.getGeneration?.()) {
      listener(existing.latest.event)
    }
    return () => existing.listeners.delete(listener)
  }

  const feed: VideoJobsFeed = { listeners: new Set([listener]) }
  videoJobsFeeds.set(client, feed)
  const stopStateWatch = client.onStateChange((state) => {
    if (state !== 'connected') {
      feed.latest = undefined
    }
  })
  let stopStream: (() => void) | undefined
  const release = client.subscribe(VIDEO_STUDIO_SUBSCRIBE_JOBS_METHOD, {}, (raw) => {
    const event = VideoStudioJobsEventSchema.safeParse(raw)
    if (event.success) {
      feed.latest = { event: event.data, generation: client.getGeneration?.() }
      for (const notify of feed.listeners) {
        notify(event.data)
      }
    } else if (
      raw &&
      typeof raw === 'object' &&
      'type' in raw &&
      (raw.type === 'end' || raw.type === 'error')
    ) {
      videoJobsFeeds.delete(client)
      stopStateWatch()
      stopStream?.()
      for (const notify of feed.listeners) {
        notify(null)
      }
    }
  })
  if (videoJobsFeeds.get(client) === feed) {
    stopStream = release
  } else {
    release()
  }
  return () => feed.listeners.delete(listener)
}

export async function listHostGeneralChats(client: RpcClient, current: () => boolean) {
  const homeReply = await generalChatHome.request(client, null, readOptions)
  if (!current()) {
    throw new Error('Host changed')
  }
  const worktree = readGeneralChatHome(generalChatHome.interpret(homeReply))
  const [tabsReply, jobsReply] = await Promise.all([
    generalChatTabs.request(client, { worktree: `id:${worktree}` }, readOptions),
    generalChatResearchJobs.request(client, {}, readOptions).catch(() => null)
  ])
  if (!current()) {
    throw new Error('Host changed')
  }
  let researchJobs: DeepResearchJob[] = []
  if (jobsReply) {
    try {
      researchJobs = generalChatResearchJobs.interpret(jobsReply).jobs
    } catch {
      researchJobs = []
    }
  }
  return {
    worktree,
    tabs: readGeneralChatTabs(worktree, generalChatTabs.interpret(tabsReply)),
    researchJobs
  }
}

export async function listHostVideoProjects(client: RpcClient, current: () => boolean) {
  const reply = await videoProjects.request(client, {}, readOptions)
  if (!current()) {
    throw new Error('Host changed')
  }
  return videoProjects.interpret(reply)
}
