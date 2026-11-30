import { useId, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useTranslate } from '@/i18n/use-translate'
import type { VideoStudioImportMotionPackageResult } from '../../../../shared/video-studio/video-studio-style-rpc-contract'
import type { VideoStudioInspectorController } from './video-studio-inspector-types'
import { mapProductionRpcError } from './video-studio-production-errors'
import { VideoStudioMotionPackageReferences } from './VideoStudioMotionPackageReferences'
import { VideoStudioMotionPackagePreviews } from './VideoStudioMotionPackagePreviews'

export function VideoStudioMotionPackageImport({
  importPackage,
  fetchPreview,
  onImported,
  selectedPreset,
  updateBrief,
  disabled,
  inspectorError
}: {
  importPackage: VideoStudioInspectorController['importMotionPackage']
  fetchPreview: VideoStudioInspectorController['fetchMotionPackagePreview']
  onImported: () => void
  selectedPreset: unknown
  updateBrief: VideoStudioInspectorController['updateBrief']
  disabled: boolean
  inspectorError: string | null
}) {
  const t = useTranslate()
  const inputId = useId()
  const [sourcePath, setSourcePath] = useState('')
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<VideoStudioImportMotionPackageResult | null>(null)
  const [importedSource, setImportedSource] = useState('')
  const [error, setError] = useState<string | null>(null)
  const presetPaths = Array.from(
    new Set([...(result?.presetPaths ?? []), ...(result?.motion3dPresetPaths ?? [])])
  )

  async function submit(): Promise<void> {
    setBusy(true)
    setError(null)
    setResult(null)
    const source = sourcePath.trim()
    await importPackage(source)
      .then((imported) => {
        setResult(imported)
        if (imported) {
          setImportedSource(source)
          onImported()
        }
      })
      .catch((reason) => setError(mapProductionRpcError(t, reason)))
      .finally(() => setBusy(false))
  }

  return (
    <form
      className="grid min-w-0 gap-2 border-t border-border pt-4"
      onSubmit={(event) => {
        event.preventDefault()
        if (!busy && !disabled && sourcePath.trim()) {
          void submit()
        }
      }}
    >
      <Label htmlFor={inputId}>
        {t('videoStudio.motionPackageSource', 'OpenMotion package folder')}
      </Label>
      <p id={`${inputId}-description`} className="text-xs text-muted-foreground">
        {t(
          'videoStudio.motionPackageSourceHelp',
          'Enter the path from the project folder to the folder containing motion-package.json.'
        )}
      </p>
      <div className="flex flex-wrap items-start gap-2">
        <Input
          id={inputId}
          variant="code"
          aria-describedby={`${inputId}-description`}
          aria-invalid={Boolean(error)}
          className="min-h-11 flex-1 @lg:min-h-8"
          value={sourcePath}
          maxLength={512}
          disabled={busy || disabled}
          onChange={(event) => setSourcePath(event.currentTarget.value)}
        />
        <Button
          type="submit"
          size="sm"
          variant="outline"
          className="min-h-11 @lg:min-h-8"
          disabled={busy || disabled || !sourcePath.trim()}
        >
          {busy
            ? t('videoStudio.motionPackageImporting', 'Verifying package…')
            : t('videoStudio.motionPackageImport', 'Import OpenMotion package')}
        </Button>
      </div>
      {error || inspectorError ? (
        <p role="alert" className="text-xs text-destructive">
          {error ?? inspectorError}
        </p>
      ) : null}
      {typeof selectedPreset === 'string' ? (
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <p className="wrap-anywhere">
            {t('videoStudio.motionPackageSelected3dPreset', 'Selected 3D preset · {{path}}', {
              path: selectedPreset
            })}
          </p>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={disabled || busy}
            className="min-h-11 @lg:min-h-8"
            onClick={() =>
              void updateBrief({
                frontmatter: { openmotion_preset: null, openmotion_source: null }
              })
            }
          >
            {t('videoStudio.motionPackageClear3dPreset', 'Clear 3D preset')}
          </Button>
        </div>
      ) : null}
      {result ? (
        <div role="status" className="grid min-w-0 gap-1 text-xs text-muted-foreground">
          <p>
            {t('videoStudio.motionPackageImported', 'Imported {{name}} {{version}} ({{license}})', {
              name: result.name,
              version: result.version,
              license: result.license
            })}
          </p>
          <p className="font-mono wrap-anywhere">{result.snapshotPath}</p>
          {result.assetIds?.length ? (
            <p>
              {t(
                'videoStudio.motionPackageAssetCount',
                'Project assets added or verified · {{count}}',
                {
                  count: result.assetIds.length
                }
              )}
            </p>
          ) : null}
          {presetPaths.length > 0 ? (
            <div>
              <p>{t('videoStudio.motionPackageInputPresets', 'Input preset references')}</p>
              <ul className="grid gap-1">
                {presetPaths.map((path) => {
                  const fullPath = `${result.snapshotPath}/${path}`
                  return (
                    <li className="flex flex-wrap items-center gap-2" key={path}>
                      <code className="wrap-anywhere">{path}</code>
                      {result.motion3dPresetPaths?.includes(path) ? (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className="min-h-11 @lg:min-h-8"
                          disabled={disabled || busy || selectedPreset === fullPath}
                          onClick={() =>
                            void updateBrief({
                              frontmatter: {
                                openmotion_preset: fullPath,
                                openmotion_source: importedSource
                              }
                            })
                          }
                        >
                          {t('videoStudio.motionPackageUse3dPreset', 'Use for 3D generation')}
                        </Button>
                      ) : null}
                    </li>
                  )
                })}
              </ul>
            </div>
          ) : null}
          {result.referenceAnalysis ? (
            <VideoStudioMotionPackageReferences analysis={result.referenceAnalysis} />
          ) : null}
        </div>
      ) : null}
      {result?.previews ? (
        <VideoStudioMotionPackagePreviews
          key={result.snapshotPath}
          packageId={result.snapshotPath.split('/').at(-1) ?? ''}
          previews={result.previews}
          fetchPreview={fetchPreview}
        />
      ) : null}
    </form>
  )
}
