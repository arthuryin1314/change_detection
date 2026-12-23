import type {
  ChangeResultDetail,
  ChangeTransitionSnapshot,
} from '@/types/change/classification'

export interface TransitionLegendItem {
  code: number
  before: { id: number; name: string; color?: string }
  after: { id: number; name: string; color?: string }
  color: string
}

export interface TransitionEntry extends TransitionLegendItem {
  pixelCount: number
  areaM2: number
}

export interface TransitionTotals {
  unchangedPixelCount: number
  unchangedAreaM2: number
  nodataPixelCount: number
  nodataAreaM2: number
}

function transitionSnapshot(value: unknown): ChangeTransitionSnapshot | null {
  if (typeof value !== 'object' || value === null) return null
  const candidate = value as ChangeTransitionSnapshot
  const counts = candidate.transition_pixel_counts
  const areas = candidate.transition_area_m2
  if (
    !Array.isArray(counts)
    || counts.length !== 36
    || !counts.every(item => Number.isFinite(item) && item >= 0)
    || !Array.isArray(areas)
    || areas.length !== 36
    || !areas.every(item => Number.isFinite(item) && item >= 0)
  ) return null
  return candidate
}

export function hasTransitionSnapshot(result: unknown): boolean {
  if (typeof result !== 'object' || result === null) return false
  return transitionSnapshot((result as { transition?: unknown }).transition) !== null
}

export function legacyTransitionMessage(result: unknown): string {
  return hasTransitionSnapshot(result)
    ? ''
    : '这条记录只保存了变化面积表，没有可查看的变化图。请查看上方表格。'
}

export function buildTransitionEntries(
  result: Pick<ChangeResultDetail, 'classes'> & { transition?: unknown },
  legend: TransitionLegendItem[] | null,
): TransitionEntry[] {
  const snapshot = transitionSnapshot(result.transition)
  if (snapshot === null) return []
  if (legend === null) return []
  const counts = snapshot.transition_pixel_counts as number[]
  const areas = snapshot.transition_area_m2 as number[]
  const byCode = new Map(legend.map(item => [item.code, item]))
  const entries: TransitionEntry[] = []
  for (let code = 0; code < 36; code += 1) {
    const before = Math.floor(code / 6)
    const after = code % 6
    if (before === after || (counts[code] === 0 && areas[code] === 0)) continue
    const item = byCode.get(code)
    if (item === undefined) continue
    entries.push({ ...item, pixelCount: counts[code], areaM2: areas[code] })
  }
  return entries
}

export function transitionTotals(result: { transition?: unknown }): TransitionTotals {
  const snapshot = transitionSnapshot(result.transition)
  return {
    unchangedPixelCount: snapshot?.unchanged_pixel_count ?? 0,
    unchangedAreaM2: snapshot?.unchanged_area_m2 ?? 0,
    nodataPixelCount: snapshot?.nodata_pixel_count ?? 0,
    nodataAreaM2: snapshot?.nodata_area_m2 ?? 0,
  }
}
