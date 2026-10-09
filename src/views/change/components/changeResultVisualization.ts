import type {
  ChangeResultDetail,
  ChangeTransitionSnapshot,
} from '@/types/changeResult'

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

const TRANSITION_COLORS: Readonly<Record<number, string>> = Object.freeze({
  1: '#e6194b', 2: '#3cb44b', 3: '#ffe119', 4: '#0082c8', 5: '#f58230',
  6: '#911eb4', 8: '#46f0f0', 9: '#f032e6', 10: '#d2f53c', 11: '#fabebe',
  12: '#008080', 13: '#e6beff', 14: '#aa6e28', 15: '#fffac8', 16: '#800000',
  17: '#aaffc3', 18: '#808000', 19: '#ffd8b1', 20: '#000080', 21: '#808080',
  22: '#ffffff', 23: '#646464', 24: '#282828', 25: '#b4b4b4', 26: '#505050',
  27: '#c86464', 28: '#64c864', 29: '#6464c8', 30: '#c8c864', 31: '#64c8c8',
  32: '#c864c8', 33: '#969632', 34: '#329696', 35: '#963296',
})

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
    : '该历史结果仅保存旧版变化矩阵，暂无多值转移结果'
}

function fallbackLegend(classes: Array<{ id: number; name: string }>): TransitionLegendItem[] {
  const entries: TransitionLegendItem[] = []
  for (let before = 0; before < 6; before += 1) {
    for (let after = 0; after < 6; after += 1) {
      if (before === after) continue
      const code = before * 6 + after
      entries.push({
        code,
        before: { id: before, name: classes[before].name },
        after: { id: after, name: classes[after].name },
        color: TRANSITION_COLORS[code] || '#64748b',
      })
    }
  }
  return entries
}

export function buildTransitionEntries(
  result: Pick<ChangeResultDetail, 'classes'> & { transition?: unknown },
  legend: TransitionLegendItem[] | null,
): TransitionEntry[] {
  const snapshot = transitionSnapshot(result.transition)
  if (snapshot === null) return []
  const counts = snapshot.transition_pixel_counts as number[]
  const areas = snapshot.transition_area_m2 as number[]
  const byCode = new Map((legend || fallbackLegend(result.classes)).map(item => [item.code, item]))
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
