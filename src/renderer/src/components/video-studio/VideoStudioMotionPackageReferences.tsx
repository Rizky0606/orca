import { useTranslate, type Translate } from '@/i18n/use-translate'
import type {
  MotionPackageReferenceAnalysis,
  MotionPackageReferenceIssue
} from '../../../../shared/video-studio/video-studio-style-rpc-contract'

function issueLabel(t: Translate, kind: MotionPackageReferenceIssue['kind']): string {
  switch (kind) {
    case 'not-in-inventory':
      return t('videoStudio.motionPackageReferenceUnlisted', 'File absent from inventory')
    case 'outside-package':
      return t('videoStudio.motionPackageReferenceOutside', 'Link leaves the package')
    case 'invalid-target':
      return t('videoStudio.motionPackageReferenceInvalid', 'Invalid link destination')
    case 'design-link-missing':
      return t('videoStudio.motionPackageReferenceDesign', 'Design section needs this link')
  }
}

export function VideoStudioMotionPackageReferences({
  analysis
}: {
  analysis: MotionPackageReferenceAnalysis
}) {
  const t = useTranslate()
  return (
    <div className="grid min-w-0 gap-1 pt-2">
      <p className="font-medium text-foreground">
        {t('videoStudio.motionPackageReferences', 'Reference analysis')}
      </p>
      <p>
        {t(
          'videoStudio.motionPackageReferenceSummary',
          'Documents checked {{documents}} · bundled links {{bundled}} · external links {{external}}',
          {
            documents: analysis.documentsScanned,
            bundled: analysis.bundledLinks,
            external: analysis.externalLinks
          }
        )}
      </p>
      {analysis.documentsSkipped ? (
        <p>
          {t('videoStudio.motionPackageReferenceSkipped', 'Documents skipped {{count}}', {
            count: analysis.documentsSkipped
          })}
        </p>
      ) : null}
      {analysis.issues.length ? (
        <ul className="grid gap-1">
          {analysis.issues.map((issue) => (
            <li key={JSON.stringify(issue)} className="wrap-anywhere">
              <span className="font-mono">{issue.document}</span>
              {' · '}
              {issueLabel(t, issue.kind)}
              {' · '}
              <span className="font-mono">{issue.target}</span>
            </li>
          ))}
        </ul>
      ) : null}
      {analysis.issueCount > analysis.issues.length ? (
        <p>
          {t('videoStudio.motionPackageReferenceMore', 'Additional findings {{count}}', {
            count: analysis.issueCount - analysis.issues.length
          })}
        </p>
      ) : null}
    </div>
  )
}
