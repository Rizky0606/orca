import { posix } from 'node:path'
import type { RootContent } from 'mdast'
import remarkFrontmatter from 'remark-frontmatter'
import remarkParse from 'remark-parse'
import { unified } from 'unified'
import { visitParents } from 'unist-util-visit-parents'
import { isPluginRepositoryPath } from '../../../shared/plugins/installation/plugin-path-safety'
import type {
  MotionPackageReferenceAnalysis,
  MotionPackageReferenceIssue
} from '../../../shared/video-studio/video-studio-style-rpc-contract'

const parser = unified().use(remarkParse).use(remarkFrontmatter)
const maxDocumentBytes = 128 * 1024
const maxAnalysisBytes = 1024 * 1024
const maxReportedIssues = 25

function resolveLink(document: string, url: string) {
  if (/^(?:https?:|mailto:|\/\/)/i.test(url)) {
    return { kind: 'external' } as const
  }
  const target = url.split(/[?#]/, 1)[0] ?? ''
  if (!target) {
    return { kind: 'anchor' } as const
  }
  let decoded: string
  try {
    decoded = decodeURIComponent(target)
  } catch {
    return { kind: 'invalid-target' } as const
  }
  if (decoded.startsWith('/')) {
    return { kind: 'outside-package' } as const
  }
  if (
    decoded.includes('\\') ||
    [...decoded].some((character) => character.charCodeAt(0) < 32) ||
    /^[A-Za-z][A-Za-z\d+.-]*:/.test(decoded)
  ) {
    return { kind: 'invalid-target' } as const
  }
  const path = posix.normalize(posix.join(posix.dirname(document), decoded))
  if (path === '..' || path.startsWith('../')) {
    return { kind: 'outside-package' } as const
  }
  if (!isPluginRepositoryPath(path)) {
    return { kind: 'invalid-target' } as const
  }
  return { kind: 'local', path } as const
}

function isDesignHeading(node: Extract<RootContent, { type: 'heading' }>): boolean {
  const text: string[] = []
  visitParents(node, 'text', (child) => {
    text.push(child.value)
  })
  return text.join('').trim().toLowerCase() === 'design'
}

function readDocumentLinks(bytes: Buffer, checkDesign: boolean) {
  const tree = parser.parse(bytes.toString('utf8'))
  const definitions = new Map<string, string>()
  visitParents(tree, 'definition', (node) => {
    if (!definitions.has(node.identifier)) {
      definitions.set(node.identifier, node.url)
    }
  })
  const links: { url: string; inDesignSection: boolean }[] = []
  let designDepth = 0
  for (const block of tree.children) {
    if (checkDesign && block.type === 'heading') {
      if (isDesignHeading(block)) {
        designDepth = block.depth
      } else if (block.depth <= designDepth) {
        designDepth = 0
      }
    }
    visitParents(block, ['link', 'image', 'linkReference', 'imageReference'], (node) => {
      let url: string | undefined
      if (node.type === 'link' || node.type === 'image') {
        url = node.url
      } else if (node.type === 'linkReference' || node.type === 'imageReference') {
        url = definitions.get(node.identifier)
      }
      if (url !== undefined) {
        links.push({
          url,
          inDesignSection:
            designDepth > 0 && (node.type === 'link' || node.type === 'linkReference')
        })
      }
    })
  }
  return links
}

export function analyzeMotionPackageReferences(
  files: ReadonlyMap<string, Buffer>,
  designReference?: { motion: string; design: string }
): MotionPackageReferenceAnalysis | undefined {
  const analysis: MotionPackageReferenceAnalysis = {
    documentsScanned: 0,
    documentsSkipped: 0,
    bundledLinks: 0,
    externalLinks: 0,
    issueCount: 0,
    issues: []
  }
  const seenIssues = new Set<string>()
  const report = (kind: MotionPackageReferenceIssue['kind'], document: string, target: string) => {
    const key = JSON.stringify([kind, document, target])
    if (!seenIssues.has(key)) {
      seenIssues.add(key)
      analysis.issueCount++
      if (analysis.issues.length < maxReportedIssues) {
        analysis.issues.push({ kind, document, target: target.slice(0, 512) })
      }
    }
  }

  let remainingBytes = maxAnalysisBytes
  for (const [document, bytes] of files) {
    const declaredMotion = designReference?.motion === document
    if (!declaredMotion && !/\.(?:md|markdown)$/i.test(document)) {
      continue
    }
    if (bytes.length > Math.min(maxDocumentBytes, remainingBytes)) {
      analysis.documentsSkipped++
      continue
    }
    remainingBytes -= bytes.length
    let links: ReturnType<typeof readDocumentLinks>
    try {
      links = readDocumentLinks(bytes, declaredMotion)
    } catch (error) {
      if (!(error instanceof RangeError)) {
        throw error
      }
      analysis.documentsSkipped++
      continue
    }
    analysis.documentsScanned++
    let designLinkFound = false
    for (const { url, inDesignSection } of links) {
      const link = resolveLink(document, url)
      switch (link.kind) {
        case 'anchor':
          break
        case 'external':
          analysis.externalLinks++
          break
        case 'local':
          if (files.has(link.path)) {
            analysis.bundledLinks++
            if (inDesignSection && link.path === designReference?.design) {
              designLinkFound = true
            }
          } else {
            report('not-in-inventory', document, url)
          }
          break
        case 'invalid-target':
        case 'outside-package':
          report(link.kind, document, url)
          break
      }
    }
    if (declaredMotion && !designLinkFound) {
      report('design-link-missing', document, designReference.design)
    }
  }
  return analysis.documentsScanned || analysis.documentsSkipped ? analysis : undefined
}
