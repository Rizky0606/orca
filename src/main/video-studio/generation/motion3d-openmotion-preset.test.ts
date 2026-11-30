import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { VideoStudioProjectSchema } from '../../../shared/video-studio/video-studio-project'
import { commitBriefUpdate } from '../documents/project-research-documents'
import { computeProjectInputFingerprint } from '../engines/project-input-fingerprint'
import { importMotionPackage } from '../extensions/motion-package-import'
import { scaffoldHyperFramesComposition } from '../video-studio-hyperframes-template'
import { VideoStudioLockCoordinator } from '../video-studio-locks'
import { VideoStudioTransactionCoordinator } from '../video-studio-transactions'
import { VideoStudioTrustStore } from '../video-studio-trust-store'
import { sha256Bytes } from '../video-studio-tx-journal'
import { readMotion3dOpenMotionPreset } from './motion3d-openmotion-preset'
import { stageMotion3dResearchDraft } from './motion3d-project-staging'
import { inspectMotion3dResearchDraft } from './motion3d-research-draft'

const roots: string[] = []
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })))
})

it('accepts bounded motion data only from its verified OpenMotion snapshot', async () => {
  const profileDir = await mkdtemp(join(tmpdir(), 'orca-motion3d-preset-'))
  roots.push(profileDir)
  const project = VideoStudioProjectSchema.parse({
    id: 'project',
    title: 'Orbit',
    prompt: 'Explain orbits',
    aspectRatio: '16:9',
    durationSeconds: 24,
    fps: 30,
    engine: 'hyperframes',
    workflowStage: 'style',
    createdAt: 0,
    updatedAt: 0
  })
  const projectDir = join(profileDir, 'project')
  await scaffoldHyperFramesComposition(projectDir, project)
  const sourceDir = join(projectDir, 'references', 'openmotion')
  await mkdir(join(sourceDir, 'presets'), { recursive: true })
  const presetPath = 'presets/orbit.json'
  const files = [
    ['MOTION.md', 'motion', '# Motion'],
    ['DESIGN.md', 'design', '# Design'],
    ['LICENSE', 'license', 'MIT'],
    ['accent.svg', 'asset', '<svg xmlns="http://www.w3.org/2000/svg"/>'],
    [presetPath, 'preset', '{"orcaMotion3d":{"cameraSweepDegrees":35,"motionSpeed":1.25}}'],
    ['presets/generic.json', 'preset', '{"headline":"Intro"}'],
    ['presets/unsafe.json', 'preset', '{"orcaMotion3d":{"motionSpeed":8,"source":"script.js"}}']
  ]
  await Promise.all(files.map(([path, , data]) => writeFile(join(sourceDir, path), data)))
  const manifest = JSON.stringify({
    specVersion: '0.2',
    name: 'orbit',
    version: '1.0.0',
    license: 'MIT',
    licenseFile: 'LICENSE',
    motion: 'MOTION.md',
    design: { path: 'DESIGN.md' },
    files: files.map(([path, role, data]) => ({ path, role, sha256: sha256Bytes(data) }))
  })
  await writeFile(join(sourceDir, 'motion-package.json'), manifest)
  const locks = new VideoStudioLockCoordinator()
  const tx = new VideoStudioTransactionCoordinator(locks)
  const { snapshotPath, motion3dPresetPaths } = await importMotionPackage({
    projectDir,
    projectId: 'project',
    sourcePath: 'references/openmotion',
    locks,
    tx
  })
  expect(motion3dPresetPaths).toEqual([presetPath])

  const path = `${snapshotPath}/${presetPath}`
  await expect(readMotion3dOpenMotionPreset(projectDir, path)).resolves.toMatchObject({
    preset: { path, cameraSweepDegrees: 35, motionSpeed: 1.25 }
  })
  for (const untrustedPath of [
    `${snapshotPath}/presets/generic.json`,
    `${snapshotPath}/presets/unsafe.json`,
    `${snapshotPath}/presets/../${presetPath}`,
    `references/openmotion/${presetPath}`
  ]) {
    await expect(readMotion3dOpenMotionPreset(projectDir, untrustedPath)).rejects.toThrow()
  }

  const trustStore = new VideoStudioTrustStore(profileDir)
  try {
    await commitBriefUpdate(tx, projectDir, project.id, {
      frontmatter: { openmotion_preset: path, openmotion_source: 'references/openmotion' }
    })
    await expect(inspectMotion3dResearchDraft(projectDir, project, trustStore)).rejects.toThrow(
      'video_studio_execution_approval_required'
    )
    await trustStore.approveProjectExecution({
      projectId: project.id,
      projectDir,
      trustState: 'approved-render'
    })
    const draft = await inspectMotion3dResearchDraft(projectDir, project, trustStore)
    expect(draft).toMatchObject({ handoff: false, openMotionPreset: { motionSpeed: 1.25 } })
    const staged = join(profileDir, 'staged')
    await scaffoldHyperFramesComposition(staged, project)
    await stageMotion3dResearchDraft(staged, draft!)
    expect(await computeProjectInputFingerprint(staged)).toEqual(
      await computeProjectInputFingerprint(projectDir)
    )

    await writeFile(join(projectDir, 'compositions', '01-opening.html'), '<p>Custom artwork</p>')
    await trustStore.approveProjectExecution({
      projectId: project.id,
      projectDir,
      trustState: 'approved-render'
    })
    await expect(inspectMotion3dResearchDraft(projectDir, project, trustStore)).resolves.toBeNull()
  } finally {
    trustStore.close()
  }

  const manifestPath = join(projectDir, snapshotPath, 'motion-package.json')
  await writeFile(manifestPath, `${manifest}\n`)
  await expect(readMotion3dOpenMotionPreset(projectDir, path)).rejects.toThrow()
  await writeFile(manifestPath, manifest)
  await writeFile(join(projectDir, path), '{"orcaMotion3d":{"motionSpeed":1.5}}')
  await expect(readMotion3dOpenMotionPreset(projectDir, path)).rejects.toThrow()
})
