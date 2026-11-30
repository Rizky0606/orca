import { decodeBase64Bytes } from '@/lib/base64-bytes'
import type { RuntimeClientTarget } from '../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import {
  MOTION_PACKAGE_MAX_BYTES,
  MotionPackagePreviewMimeSchema,
  VIDEO_STUDIO_APPLY_STYLE_PROFILE_TO_PROJECT_METHOD,
  VIDEO_STUDIO_DELETE_LIBRARY_STYLE_PROFILE_METHOD,
  VIDEO_STUDIO_DUPLICATE_STYLE_PROFILE_METHOD,
  VIDEO_STUDIO_GET_PROJECT_STYLE_STATE_METHOD,
  VIDEO_STUDIO_GET_STYLE_RECONCILIATION_DIFF_METHOD,
  VIDEO_STUDIO_IMPORT_MOTION_PACKAGE_METHOD,
  VIDEO_STUDIO_LIST_MOTION_PRESETS_METHOD,
  VIDEO_STUDIO_LIST_STYLE_PROFILES_METHOD,
  VIDEO_STUDIO_READ_MOTION_PACKAGE_PREVIEW_METHOD,
  VIDEO_STUDIO_RECONCILE_PROJECT_STYLE_METHOD,
  VIDEO_STUDIO_SAVE_LIBRARY_STYLE_PROFILE_METHOD,
  VIDEO_STUDIO_UPDATE_PROJECT_STYLE_TOKENS_METHOD,
  type VideoStudioApplyStyleProfileToProjectParams,
  type VideoStudioApplyStyleProfileToProjectResult,
  type VideoStudioDeleteLibraryStyleProfileParams,
  type VideoStudioDeleteLibraryStyleProfileResult,
  type VideoStudioDuplicateStyleProfileParams,
  type VideoStudioDuplicateStyleProfileResult,
  type VideoStudioGetProjectStyleStateParams,
  type VideoStudioGetProjectStyleStateResult,
  type VideoStudioGetStyleReconciliationDiffParams,
  type VideoStudioGetStyleReconciliationDiffResult,
  type VideoStudioImportMotionPackageResult,
  type VideoStudioListMotionPresetsParams,
  type VideoStudioListMotionPresetsResult,
  type VideoStudioListStyleProfilesResult,
  type MotionPackagePreview,
  type VideoStudioReadMotionPackagePreviewResult,
  type VideoStudioReconcileProjectStyleParams,
  type VideoStudioReconcileProjectStyleResult,
  type VideoStudioSaveLibraryStyleProfileParams,
  type VideoStudioSaveLibraryStyleProfileResult,
  type VideoStudioUpdateProjectStyleTokensParams,
  type VideoStudioUpdateProjectStyleTokensResult
} from '../../../../shared/video-studio/video-studio-style-rpc-contract'
import { callRuntimeRpc } from '../rpc/calls/runtime-rpc-call'

export async function fetchMotionPackagePreviewForTarget(
  target: RuntimeClientTarget,
  params: { projectId: string; packageId: string; preview: MotionPackagePreview },
  signal: AbortSignal,
  expectedEnvironmentPairingRevision?: number
): Promise<Blob> {
  const { projectId, packageId, preview } = params
  const { path, sizeBytes, mimeType, sha256 } = preview
  if (
    !MotionPackagePreviewMimeSchema.safeParse(mimeType).success ||
    !Number.isSafeInteger(sizeBytes) ||
    sizeBytes <= 0 ||
    sizeBytes > MOTION_PACKAGE_MAX_BYTES
  ) {
    throw new Error('video_studio_motion_package_preview_unavailable')
  }
  const bytes = new Uint8Array(sizeBytes)
  let offset = 0
  while (offset < bytes.length) {
    signal.throwIfAborted()
    const chunk = await callRuntimeRpc<VideoStudioReadMotionPackagePreviewResult>(
      target,
      VIDEO_STUDIO_READ_MOTION_PACKAGE_PREVIEW_METHOD,
      { projectId, packageId, path, offset },
      { expectedEnvironmentPairingRevision, signal }
    )
    const data = decodeBase64Bytes(chunk.dataBase64)
    if (
      chunk.mimeType !== mimeType ||
      chunk.totalBytes !== sizeBytes ||
      chunk.nextOffset !== offset + data.length ||
      !data.length ||
      chunk.nextOffset > bytes.length
    ) {
      throw new Error('video_studio_motion_package_hash_mismatch')
    }
    bytes.set(data, offset)
    offset = chunk.nextOffset
  }
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
  const hash = Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('')
  if (hash !== sha256) {
    throw new Error('video_studio_motion_package_hash_mismatch')
  }
  signal.throwIfAborted()
  return new Blob([bytes], { type: mimeType })
}

export function importVideoStudioMotionPackageForTarget(
  target: RuntimeClientTarget,
  projectId: string,
  sourcePath: string,
  expectedEnvironmentPairingRevision?: number
) {
  return callRuntimeRpc<VideoStudioImportMotionPackageResult>(
    target,
    VIDEO_STUDIO_IMPORT_MOTION_PACKAGE_METHOD,
    { projectId, sourcePath },
    { expectedEnvironmentPairingRevision }
  )
}

export function listVideoStudioStyleProfilesForTarget(
  target: RuntimeClientTarget,
  expectedEnvironmentPairingRevision?: number
) {
  return callRuntimeRpc<VideoStudioListStyleProfilesResult>(
    target,
    VIDEO_STUDIO_LIST_STYLE_PROFILES_METHOD,
    {},
    { expectedEnvironmentPairingRevision }
  )
}

export function saveLibraryVideoStudioStyleProfileForTarget(
  target: RuntimeClientTarget,
  params: VideoStudioSaveLibraryStyleProfileParams,
  expectedEnvironmentPairingRevision?: number
) {
  return callRuntimeRpc<VideoStudioSaveLibraryStyleProfileResult>(
    target,
    VIDEO_STUDIO_SAVE_LIBRARY_STYLE_PROFILE_METHOD,
    params,
    { expectedEnvironmentPairingRevision }
  )
}

export function duplicateVideoStudioStyleProfileForTarget(
  target: RuntimeClientTarget,
  params: VideoStudioDuplicateStyleProfileParams,
  expectedEnvironmentPairingRevision?: number
) {
  return callRuntimeRpc<VideoStudioDuplicateStyleProfileResult>(
    target,
    VIDEO_STUDIO_DUPLICATE_STYLE_PROFILE_METHOD,
    params,
    { expectedEnvironmentPairingRevision }
  )
}

export function deleteLibraryVideoStudioStyleProfileForTarget(
  target: RuntimeClientTarget,
  params: VideoStudioDeleteLibraryStyleProfileParams,
  expectedEnvironmentPairingRevision?: number
) {
  return callRuntimeRpc<VideoStudioDeleteLibraryStyleProfileResult>(
    target,
    VIDEO_STUDIO_DELETE_LIBRARY_STYLE_PROFILE_METHOD,
    params,
    { expectedEnvironmentPairingRevision }
  )
}

export function getVideoStudioProjectStyleStateForTarget(
  target: RuntimeClientTarget,
  params: VideoStudioGetProjectStyleStateParams,
  expectedEnvironmentPairingRevision?: number
) {
  return callRuntimeRpc<VideoStudioGetProjectStyleStateResult>(
    target,
    VIDEO_STUDIO_GET_PROJECT_STYLE_STATE_METHOD,
    params,
    { expectedEnvironmentPairingRevision }
  )
}

export function applyVideoStudioStyleProfileToProjectForTarget(
  target: RuntimeClientTarget,
  params: VideoStudioApplyStyleProfileToProjectParams,
  expectedEnvironmentPairingRevision?: number
) {
  return callRuntimeRpc<VideoStudioApplyStyleProfileToProjectResult>(
    target,
    VIDEO_STUDIO_APPLY_STYLE_PROFILE_TO_PROJECT_METHOD,
    params,
    { expectedEnvironmentPairingRevision }
  )
}

export function updateVideoStudioProjectStyleTokensForTarget(
  target: RuntimeClientTarget,
  params: VideoStudioUpdateProjectStyleTokensParams,
  expectedEnvironmentPairingRevision?: number
) {
  return callRuntimeRpc<VideoStudioUpdateProjectStyleTokensResult>(
    target,
    VIDEO_STUDIO_UPDATE_PROJECT_STYLE_TOKENS_METHOD,
    params,
    { expectedEnvironmentPairingRevision }
  )
}

export function getVideoStudioStyleReconciliationDiffForTarget(
  target: RuntimeClientTarget,
  params: VideoStudioGetStyleReconciliationDiffParams,
  expectedEnvironmentPairingRevision?: number
) {
  return callRuntimeRpc<VideoStudioGetStyleReconciliationDiffResult>(
    target,
    VIDEO_STUDIO_GET_STYLE_RECONCILIATION_DIFF_METHOD,
    params,
    { expectedEnvironmentPairingRevision }
  )
}

export function reconcileVideoStudioProjectStyleForTarget(
  target: RuntimeClientTarget,
  params: VideoStudioReconcileProjectStyleParams,
  expectedEnvironmentPairingRevision?: number
) {
  return callRuntimeRpc<VideoStudioReconcileProjectStyleResult>(
    target,
    VIDEO_STUDIO_RECONCILE_PROJECT_STYLE_METHOD,
    params,
    { expectedEnvironmentPairingRevision }
  )
}

export function listVideoStudioMotionPresetsForTarget(
  target: RuntimeClientTarget,
  params: VideoStudioListMotionPresetsParams = {},
  expectedEnvironmentPairingRevision?: number
) {
  return callRuntimeRpc<VideoStudioListMotionPresetsResult>(
    target,
    VIDEO_STUDIO_LIST_MOTION_PRESETS_METHOD,
    params,
    { expectedEnvironmentPairingRevision }
  )
}
