import {
  videoStudioDimensionsForAspectRatio,
  type VideoStudioProject
} from '../../shared/video-studio/video-studio-project'
import {
  AssetPathMotionPresetSchema,
  type AssetPathMotionPreset,
  type MasterAssetRecord
} from '../../shared/video-studio/video-studio-asset-contract'
import type { SceneSpec } from '../../shared/video-studio/video-studio-storyboard-contract'
import { StyleProfileSchema } from '../../shared/video-studio/video-studio-style-contract'
import { inspectProjectAssetRegistry } from './assets/project-asset-registry'
import { toCanonicalProjectAssetPath } from './assets/asset-path-containment'
import { parseDurationSeconds } from './documents/composition-html-inspector'
import { formatStoryboardMarkdown } from './documents/storyboard-markdown-serializer'
import { parseStoryboardMarkdown } from './documents/video-studio-markdown-sync'
import { createHostVideoEngineDeps } from './engines/host-video-engine-deps'
import { escapeHtml } from './video-studio-document-seeds'
import { buildIndexHtml, GSAP_CDN_URL } from './video-studio-html-templates'
import { resolveContainedPath } from './video-studio-path-containment'
import { renderStoryboardMusic, resolveStoryboardAudioMix } from './video-studio-storyboard-music'
import {
  formatStoryboardCaptions,
  readStoryboardNarration,
  type NarrationCaption
} from './video-studio-storyboard-narration'
import type {
  VideoStudioTransactionCoordinator,
  TransactionFileOperation
} from './video-studio-transactions'
import { readFileWithSha256, sha256Bytes } from './video-studio-tx-journal'

const manifestPath = '.orca/storyboard-build.json'
const captionsPath = 'captions/storyboard.vtt'
const motionScripts: ReadonlyMap<string, string> = new Map([
  [
    'camera.smooth_zoom',
    'tl.fromTo(visual, {scale: 1}, {scale: 1.15, duration: seconds, ease: "power2.inOut"}, 0);'
  ],
  [
    'camera.pan',
    'tl.fromTo(visual, {x: -12}, {x: 12, duration: seconds, ease: "power2.inOut"}, 0);'
  ],
  [
    'typography.counter_up',
    'tl.fromTo(root.querySelector(".counter"), {textContent: 0}, {textContent: 100, snap: "textContent", duration: seconds}, 0);'
  ],
  [
    'diagram.flow_path',
    'tl.to(root.querySelectorAll(\'[data-storyboard-path="diagram.flow_path"]\'), {attr: {"stroke-dashoffset": 0}, stagger: {amount: seconds * 0.15}, duration: seconds * 0.65, ease: "none"}, enter);'
  ],
  [
    'chart.line_draw',
    'tl.to(root.querySelectorAll(\'[data-storyboard-path="chart.line_draw"]\'), {attr: {"stroke-dashoffset": 0}, duration: seconds * 0.7, ease: "none"}, enter);'
  ]
])

function renderAsset(
  reference: string,
  assets: Map<string, MasterAssetRecord>,
  requestedPaths: AssetPathMotionPreset[],
  foundPaths: Set<AssetPathMotionPreset>
): string {
  const [id, stateId, extra] = reference.split(':')
  const asset = id ? assets.get(id) : undefined
  const stateKey = stateId ?? asset?.defaultState
  const state =
    asset && stateKey && Object.hasOwn(asset.states, stateKey) ? asset.states[stateKey] : undefined
  const format = state?.format ?? asset?.format
  if (
    extra !== undefined ||
    !asset ||
    !state ||
    !asset.supportedEngines.includes('hyperframes') ||
    !format ||
    !['svg', 'layered-svg', 'png', 'webp'].includes(format)
  ) {
    throw new Error('video_studio_storyboard_asset_unsupported')
  }
  const path = toCanonicalProjectAssetPath(state.file).split('/').map(encodeURIComponent).join('/')
  const image = `<img src="../${path}" alt="${escapeHtml(asset.name)}" data-asset-version="${asset.version}" />`
  if (!state.pathMotion) {
    return image
  }
  const { viewBox, paths } = state.pathMotion
  const overlays = requestedPaths.flatMap((preset) => {
    const geometry = paths[preset]
    if (!geometry) {
      return []
    }
    foundPaths.add(preset)
    return geometry.map(
      (d) =>
        `<path d="${escapeHtml(d)}" data-storyboard-path="${preset}" pathLength="1" stroke-dasharray="1 1" stroke-dashoffset="1" />`
    )
  })
  if (!overlays.length) {
    return image
  }
  return `<div class="storyboard-path-asset">${image}<svg class="storyboard-path-overlay" viewBox="${viewBox.join(' ')}" aria-hidden="true" fill="none" stroke="var(--hf-ink)" stroke-width="6" stroke-linecap="round" stroke-linejoin="round">${overlays.join('')}</svg></div>`
}

function renderScene(
  frame: SceneSpec,
  duration: number,
  project: VideoStudioProject,
  assets: Map<string, MasterAssetRecord>,
  { audioHtml, caption }: Awaited<ReturnType<typeof readStoryboardNarration>>
): string {
  const { width, height } = videoStudioDimensionsForAspectRatio(project.aspectRatio)
  const id = escapeHtml(frame.sceneId)
  const motion = frame.motionPresets.map((preset) => {
    const script = motionScripts.get(preset)
    if (!script) {
      throw new Error('video_studio_storyboard_motion_unsupported')
    }
    return script
  })
  const requestedPaths = AssetPathMotionPresetSchema.options.filter((preset) =>
    frame.motionPresets.includes(preset)
  )
  const foundPaths = new Set<AssetPathMotionPreset>()
  const visualAssets = frame.assets.map((ref) =>
    renderAsset(ref, assets, requestedPaths, foundPaths)
  )
  if (requestedPaths.some((preset) => !foundPaths.has(preset))) {
    throw new Error('video_studio_storyboard_motion_path_missing')
  }
  const transition =
    frame.transitionIn === 'slide'
      ? 'tl.fromTo(content, {x: 40}, {x: 0, duration: enter}, 0);'
      : frame.transitionIn === 'dissolve'
        ? 'tl.fromTo(content, {opacity: 0.2}, {opacity: 1, duration: enter}, 0);'
        : ''
  return `<template id="tpl-${id}">
  <div data-composition-id="${id}" data-width="${width}" data-height="${height}" data-duration="${duration}">
    <div class="storyboard-content">
      <h1>${escapeHtml(frame.title)}</h1>
      <div class="storyboard-visual">${visualAssets.join('')}</div>
      ${frame.motionPresets.includes('typography.counter_up') ? '<p class="counter">0</p>' : ''}
      ${frame.notes ? `<p>${escapeHtml(frame.notes)}</p>` : ''}
    </div>
    ${audioHtml}
    ${caption ? `<p id="caption-${id}" class="clip storyboard-caption" data-start="0" data-duration="${caption.end - caption.start}" data-track-index="2" data-track-kind="captions">${escapeHtml(caption.text)}</p>` : ''}
    <style>
      [data-composition-id="${id}"] .storyboard-content { width: 100%; height: 100%; display: flex; flex-direction: column; justify-content: center; gap: 24px; padding: 8%; text-align: center; overflow: hidden; background: var(--hf-bg); color: var(--hf-ink); }
      [data-composition-id="${id}"] h1 { font-family: var(--hf-display-font); font-size: clamp(42px, 5vw, 88px); margin: 0; }
      [data-composition-id="${id}"] p { font-size: clamp(22px, 2.5vw, 44px); margin: 0; overflow-wrap: anywhere; }
      [data-composition-id="${id}"] .storyboard-visual { display: flex; justify-content: center; gap: 3%; max-height: 50%; }
      [data-composition-id="${id}"] img { min-width: 0; max-width: 100%; max-height: 100%; object-fit: contain; }
      ${caption ? `[data-composition-id="${id}"] .storyboard-caption { position: absolute; inset-inline: 10%; bottom: 8%; width: max-content; max-width: 80%; margin-inline: auto; padding: 12px 20px; border-radius: 8px; background: var(--hf-surface); color: var(--hf-ink); font-size: ${Math.round(Math.min(width, height) * 0.038)}px; line-height: 1.3; text-align: center; }` : ''}
      ${
        requestedPaths.length
          ? `[data-composition-id="${id}"] .storyboard-path-asset { position: relative; display: grid; min-width: 0; }
      [data-composition-id="${id}"] .storyboard-path-overlay { position: absolute; inset: 0; width: 100%; height: 100%; }`
          : ''
      }
    </style>
    <script src="${GSAP_CDN_URL}"></script>
    <script>
      (() => {
        const root = document.querySelector('[data-composition-id="${id}"] .storyboard-content');
        const content = root;
        const visual = root.querySelector('.storyboard-visual');
        const seconds = ${duration};
        const enter = Math.min(0.4, seconds / 3);
        const tl = gsap.timeline({paused: true});
        ${transition}
        ${motion.join('\n        ')}
        window.__timelines = window.__timelines || {};
        window.__timelines['${id}'] = tl;
      })();
    </script>
  </div>
</template>
`
}

export async function buildStoryboardComposition(
  projectDir: string,
  project: VideoStudioProject,
  tx: VideoStudioTransactionCoordinator,
  deps = createHostVideoEngineDeps()
): Promise<void> {
  const read = async (path: string) =>
    readFileWithSha256(await resolveContainedPath(projectDir, path))
  const [storyboard, styleFile, index, manifest, registry] = await Promise.all([
    read('STORYBOARD.md'),
    read('styles/style-profile.json'),
    read('index.html'),
    read(manifestPath),
    inspectProjectAssetRegistry(projectDir)
  ])
  const markdown = storyboard.bytes?.toString('utf8') ?? ''
  const document = parseStoryboardMarkdown(markdown)
  if (!document?.frames.length || !styleFile.bytes) {
    throw new Error('video_studio_storyboard_build_invalid')
  }
  const mix = resolveStoryboardAudioMix(document.frontmatter)
  const style = StyleProfileSchema.parse(JSON.parse(styleFile.bytes.toString('utf8')))
  const hashes = new Map<string, string>(
    manifest.bytes ? JSON.parse(manifest.bytes.toString('utf8')) : []
  )
  const original = buildIndexHtml(project, style)
  if (
    index.bytes &&
    index.bytes.toString('utf8').replaceAll('\r\n', '\n') !== original &&
    hashes.get('index.html') !== index.sha256
  ) {
    throw new Error('video_studio_storyboard_build_conflict')
  }
  const assets = new Map(
    registry.assets
      .filter((asset) => !Object.hasOwn(registry.invariantErrors, asset.id))
      .map((asset) => [asset.id, asset])
  )
  const operations: TransactionFileOperation[] = []
  const mounts: string[] = []
  const captions: NarrationCaption[] = []
  const audibleNarration: { start: number; end: number }[] = []
  const sceneFiles = new Set<string>()
  let start = 0
  for (const frame of document.frames) {
    const duration = parseDurationSeconds(frame.duration)
    if (!duration || frame.engine !== 'hyperframes' || start + duration > 3600) {
      throw new Error('video_studio_storyboard_build_invalid')
    }
    const path = `compositions/storyboard-${frame.sceneId}.html`
    const key = path.toLowerCase()
    if (!/^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(frame.sceneId) || sceneFiles.has(key)) {
      throw new Error('video_studio_storyboard_build_invalid')
    }
    sceneFiles.add(key)
    const existing = await read(path)
    if (existing.exists && hashes.get(path) !== existing.sha256) {
      throw new Error('video_studio_storyboard_build_conflict')
    }
    const narration = await readStoryboardNarration(
      projectDir,
      frame,
      duration,
      start,
      deps,
      mix.narrationVolume
    )
    if (narration.audibleEnd !== undefined) {
      audibleNarration.push({ start, end: narration.audibleEnd })
    }
    if (narration.caption) {
      captions.push(narration.caption)
    }
    const html = renderScene(frame, duration, project, assets, narration)
    operations.push({ relativePath: path, expectedSha256: existing.sha256, content: html })
    mounts.push(
      `      <div id="storyboard-layer-${frame.sceneId}" class="clip comp-layer" data-composition-id="${frame.sceneId}" data-composition-src="./${path}" data-start="${start}" data-duration="${duration}" data-track-index="0"></div>`
    )
    start += duration
    frame.src = path
    frame.status = frame.motionPresets.length > 0 ? 'animated' : 'built'
  }
  mounts.push(...(await renderStoryboardMusic(projectDir, mix, start, audibleNarration, deps)))
  const root = buildIndexHtml({ ...project, durationSeconds: start }, style, mounts.join('\n'))
  operations.push({ relativePath: 'index.html', expectedSha256: index.sha256, content: root })
  if (captions.length || hashes.has(captionsPath)) {
    const existing = await read(captionsPath)
    if (existing.exists && hashes.get(captionsPath) !== existing.sha256) {
      throw new Error('video_studio_storyboard_build_conflict')
    }
    if (captions.length) {
      operations.push({
        relativePath: captionsPath,
        expectedSha256: existing.sha256,
        content: formatStoryboardCaptions(captions)
      })
    } else if (existing.sha256) {
      operations.push({
        kind: 'delete',
        relativePath: captionsPath,
        expectedSha256: existing.sha256
      })
    }
    hashes.delete(captionsPath)
  }
  for (const operation of operations) {
    if (operation.kind !== 'delete') {
      hashes.set(operation.relativePath, sha256Bytes(operation.content))
    }
  }
  operations.push(
    {
      relativePath: manifestPath,
      expectedSha256: manifest.sha256,
      content: JSON.stringify([...hashes])
    },
    {
      relativePath: 'STORYBOARD.md',
      expectedSha256: storyboard.sha256,
      content: formatStoryboardMarkdown(document, {
        eol: markdown.includes('\r\n') ? '\r\n' : '\n'
      })
    }
  )
  await tx.runProjectTransaction({ projectId: project.id, projectDir, operations })
}
