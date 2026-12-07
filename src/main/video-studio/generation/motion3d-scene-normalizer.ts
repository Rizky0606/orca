function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

function roundTime(value: number): number {
  return Math.round(clamp(value, 0, 1) * 10_000) / 10_000
}

function unwrapSceneEnvelope(raw: unknown): unknown {
  if (Array.isArray(raw) && raw.length === 1 && raw[0] && typeof raw[0] === 'object') {
    return raw[0]
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return raw
  }
  const obj = raw as Record<string, unknown>
  if (obj.assets !== undefined || obj.camera !== undefined) {
    return raw
  }
  if (
    Array.isArray(obj.scenes) &&
    obj.scenes.length > 0 &&
    obj.scenes[0] &&
    typeof obj.scenes[0] === 'object'
  ) {
    return obj.scenes[0]
  }
  if (obj.scene && typeof obj.scene === 'object' && !Array.isArray(obj.scene)) {
    return obj.scene
  }
  if (obj.motion && typeof obj.motion === 'object' && !Array.isArray(obj.motion)) {
    return obj.motion
  }
  return raw
}

function collectMaxOverOne(values: number[]): number {
  let max = 1
  for (const v of values) {
    if (Number.isFinite(v) && v > max) {
      max = v
    }
  }
  return max
}

function normalizeWindowedItems(items: unknown, divisor: number): unknown {
  if (!Array.isArray(items)) {
    return items
  }
  return items.map((entry) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      return entry
    }
    const src = entry as Record<string, unknown>
    const rawStart =
      typeof src.startAt === 'number' && Number.isFinite(src.startAt) ? src.startAt : undefined
    const rawEnd =
      typeof src.endAt === 'number' && Number.isFinite(src.endAt) ? src.endAt : undefined
    if (rawStart === undefined && rawEnd === undefined) {
      return entry
    }
    const needsScale =
      (rawStart !== undefined && rawStart > 1) || (rawEnd !== undefined && rawEnd > 1)
    const scale = needsScale ? Math.max(divisor, rawStart ?? 0, rawEnd ?? 0) : 1
    const next: Record<string, unknown> = { ...src }
    const startAt = rawStart !== undefined ? roundTime(rawStart / scale) : undefined
    const endAt = rawEnd !== undefined ? roundTime(rawEnd / scale) : undefined
    if (startAt !== undefined) {
      next.startAt = startAt
    }
    if (endAt !== undefined) {
      if (startAt !== undefined && endAt <= startAt) {
        if (startAt < 0.98) {
          next.endAt = roundTime(Math.min(1, startAt + 0.1))
        } else {
          delete next.endAt
        }
      } else {
        next.endAt = endAt
      }
    }
    return next
  })
}

function extractActiveObjectIntervals(tracks: unknown): { start: number; end: number }[] {
  if (!Array.isArray(tracks)) {
    return []
  }
  const intervals: { start: number; end: number }[] = []
  for (const track of tracks) {
    if (!track || typeof track !== 'object' || Array.isArray(track)) {
      continue
    }
    const { target, keyframes } = track as Record<string, unknown>
    if (!target || typeof target !== 'object' || !Array.isArray(keyframes)) {
      continue
    }
    for (let i = 1; i < keyframes.length; i += 1) {
      const prev = keyframes[i - 1] as Record<string, unknown> | undefined
      const curr = keyframes[i] as Record<string, unknown> | undefined
      if (
        prev &&
        curr &&
        typeof prev.at === 'number' &&
        typeof curr.at === 'number' &&
        typeof prev.value === 'number' &&
        typeof curr.value === 'number' &&
        curr.at > prev.at &&
        curr.value !== prev.value
      ) {
        intervals.push({ start: prev.at, end: curr.at })
      }
    }
  }
  return intervals.sort((a, b) => a.start - b.start || a.end - b.end)
}

function snapToActiveIntervals(
  at: number,
  intervals: readonly { start: number; end: number }[]
): number {
  let best = at
  let bestDist = Infinity
  for (const { start, end } of intervals) {
    const candidate = clamp(at, start, end)
    const dist = Math.abs(candidate - at)
    if (dist < bestDist) {
      bestDist = dist
      best = candidate
    }
  }
  return roundTime(best)
}

function normalizeBeats(beats: unknown, tracks: unknown, scale: number): unknown {
  if (!Array.isArray(beats) || beats.length === 0) {
    return beats
  }
  const intervals = extractActiveObjectIntervals(tracks)
  if (intervals.length === 0) {
    return beats
  }
  const globalEnd = Math.max(...intervals.map((i) => i.end))
  const mapped: { at: number; action: unknown; rest: Record<string, unknown> }[] = []
  for (const item of beats) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      return beats
    }
    const obj = item as Record<string, unknown>
    if (typeof obj.at !== 'number' || !Number.isFinite(obj.at)) {
      return beats
    }
    const rawAt = scale > 1 ? obj.at / scale : obj.at
    const snapped = snapToActiveIntervals(clamp(rawAt, 0, 1), intervals)
    const { at: _at, action, ...rest } = obj
    mapped.push({ at: snapped, action, rest })
  }
  mapped.sort((a, b) => a.at - b.at)
  const placed: Record<string, unknown>[] = []
  let prevAt = -1
  for (const entry of mapped) {
    let at = entry.at
    if (at <= prevAt) {
      const nudged = roundTime(prevAt + 0.01)
      const validInterval = intervals.find(({ start, end }) => nudged >= start && nudged <= end)
      if (validInterval) {
        at = nudged
      } else {
        const nextInterval = intervals.find(({ start }) => start > prevAt)
        if (nextInterval && nextInterval.start <= globalEnd) {
          at = roundTime(nextInterval.start)
        } else {
          continue
        }
      }
    }
    prevAt = at
    placed.push({ ...entry.rest, at, action: entry.action })
  }
  return placed.length > 0 ? placed : beats
}

/** Normalizes wrapped envelopes, second-based timestamps (>1), and out-of-window beats before strict Zod validation. */
export function normalizeSceneMotionInput(raw: unknown): unknown {
  const unwrapped = unwrapSceneEnvelope(raw)
  if (!unwrapped || typeof unwrapped !== 'object' || Array.isArray(unwrapped)) {
    return unwrapped
  }
  const obj = unwrapped as Record<string, unknown>

  const editorialTimes: number[] = []
  for (const key of ['flowStreams', 'callouts', 'dataCards'] as const) {
    const list = obj[key]
    if (!Array.isArray(list)) {
      continue
    }
    for (const item of list) {
      if (item && typeof item === 'object' && !Array.isArray(item)) {
        const rec = item as Record<string, unknown>
        if (typeof rec.startAt === 'number') {
          editorialTimes.push(rec.startAt)
        }
        if (typeof rec.endAt === 'number') {
          editorialTimes.push(rec.endAt)
        }
      }
    }
  }
  const editorialDivisor = collectMaxOverOne(editorialTimes)

  const trackBeatTimes: number[] = []
  if (Array.isArray(obj.tracks)) {
    for (const t of obj.tracks) {
      if (t && typeof t === 'object' && Array.isArray((t as Record<string, unknown>).keyframes)) {
        for (const kf of (t as Record<string, unknown>).keyframes as unknown[]) {
          if (
            kf &&
            typeof kf === 'object' &&
            typeof (kf as Record<string, unknown>).at === 'number'
          ) {
            trackBeatTimes.push((kf as Record<string, unknown>).at as number)
          }
        }
      }
    }
  }
  if (Array.isArray(obj.beats)) {
    for (const b of obj.beats) {
      if (b && typeof b === 'object' && typeof (b as Record<string, unknown>).at === 'number') {
        trackBeatTimes.push((b as Record<string, unknown>).at as number)
      }
    }
  }
  const timelineDivisor = collectMaxOverOne(trackBeatTimes)

  const next: Record<string, unknown> = { ...obj }
  if (timelineDivisor > 1 && Array.isArray(obj.tracks)) {
    next.tracks = obj.tracks.map((t) => {
      if (!t || typeof t !== 'object' || !Array.isArray((t as Record<string, unknown>).keyframes)) {
        return t
      }
      const tr = t as Record<string, unknown>
      return {
        ...tr,
        keyframes: (tr.keyframes as unknown[]).map((kf) =>
          kf && typeof kf === 'object' && typeof (kf as Record<string, unknown>).at === 'number'
            ? {
                ...(kf as Record<string, unknown>),
                at: roundTime(((kf as Record<string, unknown>).at as number) / timelineDivisor)
              }
            : kf
        )
      }
    })
  }
  if (obj.flowStreams !== undefined) {
    next.flowStreams = normalizeWindowedItems(obj.flowStreams, editorialDivisor)
  }
  if (obj.callouts !== undefined) {
    next.callouts = normalizeWindowedItems(obj.callouts, editorialDivisor)
  }
  if (obj.dataCards !== undefined) {
    next.dataCards = normalizeWindowedItems(obj.dataCards, editorialDivisor)
  }
  if (Array.isArray(obj.sfxCues)) {
    const sfxTimes = obj.sfxCues
      .map((c) => (c && typeof c === 'object' ? (c as Record<string, unknown>).at : undefined))
      .filter((v): v is number => typeof v === 'number')
    const sfxDivisor = collectMaxOverOne([...sfxTimes, editorialDivisor, timelineDivisor])
    const needsSfxScale = sfxTimes.some((v) => v > 1)
    next.sfxCues = obj.sfxCues.map((c) => {
      if (!c || typeof c !== 'object' || typeof (c as Record<string, unknown>).at !== 'number') {
        return c
      }
      const rec = c as Record<string, unknown>
      const at = needsSfxScale
        ? roundTime((rec.at as number) / sfxDivisor)
        : roundTime(rec.at as number)
      return { ...rec, at }
    })
  }
  if (obj.beats !== undefined) {
    next.beats = normalizeBeats(obj.beats, next.tracks, timelineDivisor)
  }
  return next
}
