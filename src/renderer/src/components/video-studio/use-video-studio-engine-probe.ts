import { useEffect, useState } from 'react'
import { probeVideoStudioEnginesForTarget } from '@/runtime/video-studio/video-studio-client'
import type { RuntimeClientTarget } from '../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import type { VideoStudioEngineStatus } from '../../../../shared/video-studio/video-studio-rpc-contract'

export function useVideoStudioEngineProbe(
  target: RuntimeClientTarget,
  pairingRevision: number | undefined
): {
  engines: VideoStudioEngineStatus[] | null
  probingEngines: boolean
  reprobeEngines: () => void
} {
  const [engines, setEngines] = useState<VideoStudioEngineStatus[] | null>(null)
  const [probingEngines, setProbingEngines] = useState(true)
  const [probeTrigger, setProbeTrigger] = useState(0)

  useEffect(() => {
    let cancelled = false
    void probeVideoStudioEnginesForTarget(target, pairingRevision)
      .then((res) => {
        if (!cancelled) {
          setEngines(res.engines)
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) {
          setProbingEngines(false)
        }
      })
    return () => {
      cancelled = true
    }
  }, [target, pairingRevision, probeTrigger])

  return {
    engines,
    probingEngines,
    reprobeEngines: () => {
      setProbingEngines(true)
      setProbeTrigger((n) => n + 1)
    }
  }
}
