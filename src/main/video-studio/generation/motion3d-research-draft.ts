import { lstat, readdir } from 'node:fs/promises'
import { join, posix } from 'node:path'
import type { VideoStudioProject } from '../../../shared/video-studio/video-studio-project'
import {
  StoryboardDocumentSchema,
  type VideoStudioResearchSource
} from '../../../shared/video-studio/video-studio-storyboard-contract'
import { parseSourcesJson, readContainedDisk } from '../documents/project-research-documents'
import { readProjectRegistryForMutation } from '../assets/project-asset-registry'
import {
  assertPackagePath,
  MOTION_PACKAGE_INVALID,
  readPackageFile,
  resolvePackageFile
} from '../extensions/motion-package-files'
import {
  parseStoryboardMarkdown,
  splitYamlFrontmatter
} from '../documents/video-studio-markdown-sync'
import { buildDefaultStyleProfile } from '../video-studio-default-styles'
import { buildDocumentSeeds, buildStoryboardScriptSeed } from '../video-studio-document-seeds'
import {
  buildIndexHtml,
  buildOpeningCompositionHtml,
  OPENING_COMPOSITION_ID
} from '../video-studio-html-templates'
import {
  buildHyperFramesConfig,
  buildMetaJson,
  buildPackageJson,
  buildProjectJson,
  HYPERFRAMES_ASSET_SUBDIRS
} from '../video-studio-hyperframes-template'
import type { VideoStudioTrustStore } from '../video-studio-trust-store'
import { canonicalRealpath } from '../video-studio-path-containment'
import { sha256Bytes } from '../video-studio-tx-journal'
import type { ClaimLedgerEntry } from './motion3d-claim-ledger'
import type { TopicSelectionArtifact } from './story-engine/topic-discovery'
import {
  readMotion3dOpenMotionPreset,
  type Motion3dOpenMotionPreset
} from './motion3d-openmotion-preset'

export type Motion3dResearchContext = {
  brief: string
  report: string
  sources: VideoStudioResearchSource[]
  outline: { title: string; notes?: string }[]
  claims?: ClaimLedgerEntry[]
  topicSelection?: TopicSelectionArtifact
  failedTopics?: { title: string; query: string; status: 'riset_gagal' }[]
}

type DraftFile = { bytes: Buffer; sha256: string }

export type Motion3dResearchDraft = {
  files: Map<string, DraftFile>
  context: Motion3dResearchContext
  handoff: boolean
  openMotionPreset?: Motion3dOpenMotionPreset
  packageDirectories?: string[]
}

const scaffoldDirectories = new Set([
  '.orca',
  '.orca/.staging',
  'assets',
  ...HYPERFRAMES_ASSET_SUBDIRS.map((name) => `assets/${name}`),
  'compositions',
  'compositions/components',
  'references',
  'renders',
  'styles'
])

const RUNTIME_DRAFT_IGNORE_DIRS = new Set(['stages', 'metrics', '.orca/tts-cache'])

async function readScaffoldFiles(
  projectDir: string,
  knownFiles: Set<string>,
  knownDirectories: Set<string>,
  packageFiles: Map<string, Buffer>,
  relativeDir = '',
  files = new Map<string, DraftFile>()
): Promise<Map<string, DraftFile> | null> {
  for (const entry of await readdir(join(projectDir, relativeDir), { withFileTypes: true })) {
    const path = relativeDir ? `${relativeDir}/${entry.name}` : entry.name
    if (entry.isDirectory() && RUNTIME_DRAFT_IGNORE_DIRS.has(path)) {
      continue
    }
    if (entry.isDirectory() && knownDirectories.has(path)) {
      if (
        !(await readScaffoldFiles(
          projectDir,
          knownFiles,
          knownDirectories,
          packageFiles,
          path,
          files
        ))
      ) {
        return null
      }
    } else if (entry.isFile() && packageFiles.has(path)) {
      const expected = packageFiles.get(path)!
      const bytes = await readPackageFile(
        await resolvePackageFile(projectDir, path),
        expected.length
      )
      if (!bytes?.equals(expected)) {
        return null
      }
      files.set(path, { bytes: expected, sha256: sha256Bytes(expected) })
    } else if (entry.isFile() && knownFiles.has(path)) {
      const { bytes, sha256 } = await readContainedDisk(projectDir, path)
      if (!bytes || !sha256) {
        return null
      }
      files.set(path, { bytes, sha256 })
    } else {
      return null
    }
  }
  return files
}

async function readSelectedMotionPackage(projectDir: string, frontmatter: Record<string, unknown>) {
  const selected = frontmatter.openmotion_preset
  if (selected === undefined || selected === null) {
    return null
  }
  const { preset, snapshot, files, assets, assetFiles } = await readMotion3dOpenMotionPreset(
    projectDir,
    selected
  )
  const registry = await readProjectRegistryForMutation(projectDir)
  if (
    registry.doc.assets.length !== assets.length ||
    assets.some((asset) => {
      const existing = registry.doc.assets.find(({ id }) => id === asset.id)
      return (
        existing?.states.default?.file !== asset.states.default?.file ||
        existing?.states.default?.sha256 !== asset.states.default?.sha256
      )
    })
  ) {
    throw new Error(MOTION_PACKAGE_INVALID)
  }
  const packageDirectories = [snapshot]
  const source = frontmatter.openmotion_source
  if (source !== undefined && source !== null) {
    if (typeof source !== 'string') {
      throw new Error(MOTION_PACKAGE_INVALID)
    }
    assertPackagePath(source)
    const top = source.split('/')[0].toLowerCase()
    if (
      top.startsWith('.') ||
      top === 'extensions' ||
      top === 'scenes' ||
      (scaffoldDirectories.has(top) && !source.startsWith('references/'))
    ) {
      throw new Error(MOTION_PACKAGE_INVALID)
    }
    const sourceDir = await resolvePackageFile(projectDir, source)
    if ((await lstat(sourceDir).catch(() => null))?.isDirectory()) {
      packageDirectories.push(source)
    }
  }
  const packageFiles = new Map(
    assetFiles.map(({ relativePath, bytes }) => [relativePath, bytes] as const)
  )
  for (const directory of packageDirectories) {
    for (const [path, bytes] of files) {
      packageFiles.set(`${directory}/${path}`, bytes)
    }
  }
  return { preset, packageDirectories, packageFiles, registrySha256: registry.sha256 }
}

export async function inspectMotion3dResearchDraft(
  projectDir: string,
  project: VideoStudioProject,
  trustStore: VideoStudioTrustStore
): Promise<Motion3dResearchDraft | null> {
  if (
    project.engine !== 'hyperframes' ||
    project.workflowStage === 'production' ||
    project.renders.length > 0 ||
    !(await lstat(projectDir).catch(() => null))?.isDirectory()
  ) {
    return null
  }
  const projectRoot = await canonicalRealpath(projectDir)
  const briefDisk = await readContainedDisk(projectRoot, 'BRIEF.md')
  const brief = splitYamlFrontmatter(briefDisk.bytes?.toString('utf8') ?? '')
  const handoff = brief.frontmatter.handoff_source === 'general-chat'
  const motionPackage = await readSelectedMotionPackage(projectRoot, brief.frontmatter)
  if (!handoff && !motionPackage) {
    return null
  }

  const style = buildDefaultStyleProfile(project)
  const seeds = buildDocumentSeeds(project, style)
  const originalFiles = {
    'index.html': buildIndexHtml(project, style),
    [`compositions/${OPENING_COMPOSITION_ID}.html`]: buildOpeningCompositionHtml(project, style),
    'hyperframes.json': buildHyperFramesConfig(),
    'meta.json': buildMetaJson(project),
    'package.json': buildPackageJson(project),
    'project.json': buildProjectJson(project)
  }
  const packageFiles = motionPackage?.packageFiles ?? new Map<string, Buffer>()
  const knownDirectories = new Set(scaffoldDirectories)
  for (const path of packageFiles.keys()) {
    let directory = posix.dirname(path)
    while (directory !== '.') {
      knownDirectories.add(directory)
      directory = posix.dirname(directory)
    }
  }
  const files = await readScaffoldFiles(
    projectRoot,
    new Set([
      ...Object.keys(seeds),
      ...Object.keys(originalFiles),
      '.gitignore',
      '.orca/schema-version.json'
    ]),
    knownDirectories,
    packageFiles
  )
  const read = (path: string) => files?.get(path)?.bytes.toString('utf8')
  if (
    !files ||
    briefDisk.sha256 !== files.get('BRIEF.md')?.sha256 ||
    !files.has('styles/style-profile.json') ||
    [...packageFiles.keys()].some((path) => !files.has(path)) ||
    (motionPackage
      ? files.get('assets/asset-registry.json')?.sha256 !== motionPackage.registrySha256
      : read('assets/asset-registry.json') !== seeds['assets/asset-registry.json']) ||
    Object.entries(originalFiles).some(([path, original]) => read(path) !== original)
  ) {
    return null
  }

  const rawStoryboard = read('STORYBOARD.md')
  const report = read('references/research-notes.md')
  const rawSources = read('references/sources.json')
  if (rawStoryboard === undefined || report === undefined || rawSources === undefined) {
    return null
  }
  const storyboard = StoryboardDocumentSchema.safeParse(parseStoryboardMarkdown(rawStoryboard))
  if (
    !storyboard.success ||
    storyboard.data.lockedSections.length ||
    storyboard.data.frontmatter.voiceProfile ||
    storyboard.data.frontmatter.audioMix ||
    storyboard.data.frames.length === 0 ||
    storyboard.data.frames.some(
      (frame) =>
        frame.status !== 'outline' ||
        frame.engine !== 'hyperframes' ||
        frame.assets.length ||
        frame.voiceover?.trim() ||
        frame.voiceoverFile ||
        frame.lockedSections.length
    ) ||
    (handoff
      ? read('SCRIPT.md') !== buildStoryboardScriptSeed(project.title, storyboard.data.frames)
      : read('SCRIPT.md') !== seeds['SCRIPT.md'] || rawStoryboard !== seeds['STORYBOARD.md'])
  ) {
    return null
  }
  await trustStore.assertApprovedForExecution({
    projectId: project.id,
    projectDir,
    mode: 'render'
  })
  return {
    files,
    handoff,
    ...(motionPackage
      ? {
          openMotionPreset: motionPackage.preset,
          packageDirectories: motionPackage.packageDirectories
        }
      : {}),
    context: {
      brief: brief.body,
      report,
      sources: parseSourcesJson(rawSources),
      outline: storyboard.data.frames.map(({ title, notes }) => ({ title, notes }))
    }
  }
}
