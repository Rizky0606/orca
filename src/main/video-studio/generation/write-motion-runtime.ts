import { createHash } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { readFetchResponseBytesWithinLimit } from '../../../shared/network/fetch-response-body'
import { getMainHttpClient } from '../../network/http-client'
import { GSAP_CDN_URL } from '../video-studio-html-templates'
const threeBase = 'https://cdn.jsdelivr.net/npm/three@0.181.2'
export const runtimeFiles = [
  [
    'three.module.min.js',
    `${threeBase}/build/three.module.min.js`,
    '979c1ae4b0579c9901eacf797602c0b46df129d87102c6443d14be4a1f790b70'
  ],
  [
    'three.core.min.js',
    `${threeBase}/build/three.core.min.js`,
    '295a28f4a9786dd24a2a357a4ce90921eb041127e53a508335b9a0556c1e0875'
  ],
  [
    'three-LICENSE.txt',
    `${threeBase}/LICENSE`,
    'bfe119ea4fd413f5f7ca3fcd63adb0c4a073ed39daa2fe7d3e6b769e21272601'
  ],
  ['gsap.min.js', GSAP_CDN_URL, 'c174bfce53a729418d57a8ad8625e7247c793a22fef8e2851e3cfa3de9cd8280']
] as const

export async function writeMotionRuntime(projectDir: string, signal: AbortSignal): Promise<void> {
  const vendor = join(projectDir, 'assets', 'vendor')
  await mkdir(vendor)
  const downloadSignal = AbortSignal.any([signal, AbortSignal.timeout(30_000)])
  for (const [name, url, expectedHash] of runtimeFiles) {
    const response = await getMainHttpClient().fetch(url, {
      credentials: 'omit',
      redirect: 'error',
      signal: downloadSignal
    })
    if (!response.ok) {
      await response.body?.cancel()
      throw new Error('Cannot load the motion runtime')
    }
    const bytes = await readFetchResponseBytesWithinLimit(response, 512 * 1024)
    if (createHash('sha256').update(bytes).digest('hex') !== expectedHash) {
      throw new Error('The motion runtime did not match the pinned checksum')
    }
    await writeFile(join(vendor, name), bytes)
  }
}
