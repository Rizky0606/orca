import { posix } from 'node:path'
import {
  detectImageFileSignature,
  IMAGE_SIGNATURE_BYTES
} from '../../../shared/file-content/image-file-signature'
import type {
  MotionPackagePreview,
  VideoStudioReadMotionPackagePreviewParams,
  VideoStudioReadMotionPackagePreviewResult
} from '../../../shared/video-studio/video-studio-style-rpc-contract'
import { resolveCanonicalRoot } from '../video-studio-path-containment'
import { sha256Bytes } from '../video-studio-tx-journal'
import {
  assertPackagePath,
  MOTION_PACKAGE_MANIFEST_BYTES,
  MOTION_PACKAGE_MANIFEST_NAME,
  MOTION_PACKAGE_MAX_BYTES,
  motionPackageSnapshotPath,
  openPackageFile,
  parsePackageManifest,
  readPackageFile,
  resolvePackageFile
} from './motion-package-files'

const previewUnavailable = 'video_studio_motion_package_preview_unavailable'
const previewChunkBytes = 256 * 1024

function mediaType(path: string, bytes: Buffer): MotionPackagePreview['mimeType'] | null {
  const ext = posix.extname(path).toLowerCase()
  const image = detectImageFileSignature(bytes)
  if (image && (ext === `.${image.extension}` || (ext === '.jpeg' && image.extension === 'jpg'))) {
    return image.mimeType
  }
  if (ext === '.mp4' && bytes.length >= 12 && bytes.toString('ascii', 4, 8) === 'ftyp') {
    return 'video/mp4'
  }
  if (ext === '.webm' && bytes.length >= 4 && bytes.readUInt32BE(0) === 0x1a45dfa3) {
    return 'video/webm'
  }
  return null
}

export function describeMotionPackagePreviews(
  manifest: ReturnType<typeof parsePackageManifest>,
  files: ReadonlyMap<string, Buffer>
): MotionPackagePreview[] {
  const previews: MotionPackagePreview[] = []
  for (const { path, role, sha256 } of manifest.inventory) {
    if (role !== 'preview') {
      continue
    }
    const bytes = files.get(path)
    const mimeType = bytes && mediaType(path, bytes)
    if (bytes && mimeType) {
      previews.push({ path, mimeType, sizeBytes: bytes.length, sha256: sha256.toLowerCase() })
    }
  }
  return previews
}

export async function readMotionPackagePreviewChunk(
  projectDir: string,
  { packageId, path, offset }: Omit<VideoStudioReadMotionPackagePreviewParams, 'projectId'>
): Promise<VideoStudioReadMotionPackagePreviewResult> {
  assertPackagePath(path)
  const root = await resolveCanonicalRoot(projectDir)
  const snapshot = await resolvePackageFile(root, motionPackageSnapshotPath(packageId))
  const manifestPath = await resolvePackageFile(snapshot, MOTION_PACKAGE_MANIFEST_NAME)
  const bytes = await readPackageFile(manifestPath, MOTION_PACKAGE_MANIFEST_BYTES)
  if (!bytes) {
    throw new Error(previewUnavailable)
  }
  if (sha256Bytes(bytes) !== packageId) {
    throw new Error('video_studio_file_conflict')
  }
  const manifest = parsePackageManifest(bytes)
  if (!manifest.inventory.some((entry) => entry.role === 'preview' && entry.path === path)) {
    throw new Error(previewUnavailable)
  }
  const opened = await openPackageFile(
    await resolvePackageFile(snapshot, path),
    MOTION_PACKAGE_MAX_BYTES
  )
  if (!opened) {
    throw new Error(previewUnavailable)
  }
  const { file, size } = opened
  try {
    if (offset >= size) {
      throw new Error(previewUnavailable)
    }
    const header = Buffer.alloc(IMAGE_SIGNATURE_BYTES)
    const first = await file.read(header, 0, header.length, 0)
    const mimeType = mediaType(path, header.subarray(0, first.bytesRead))
    if (!mimeType) {
      throw new Error(previewUnavailable)
    }
    const chunk = Buffer.alloc(Math.min(previewChunkBytes, size - offset))
    let read = 0
    while (read < chunk.length) {
      const result = await file.read(chunk, read, chunk.length - read, offset + read)
      if (!result.bytesRead) {
        throw new Error('video_studio_file_conflict')
      }
      read += result.bytesRead
    }
    return {
      dataBase64: chunk.toString('base64'),
      mimeType,
      totalBytes: size,
      nextOffset: offset + read
    }
  } finally {
    await file.close()
  }
}
