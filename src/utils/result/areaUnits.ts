import type { AreaUnit } from '@/types/common'

export const AREA_UNIT_LABELS: Readonly<Record<AreaUnit, string>> = Object.freeze({
  ha: '公顷',
  m2: '平方米',
  km2: '平方公里',
})

const AREA_UNIT_FACTORS: Readonly<Record<AreaUnit, number>> = Object.freeze({
  ha: 10_000,
  m2: 1,
  km2: 1_000_000,
})

export function convertAreaFromM2(areaM2: number, unit: AreaUnit): number {
  return areaM2 / AREA_UNIT_FACTORS[unit]
}

export function formatAreaFromM2(areaM2: number, unit: AreaUnit): string {
  return new Intl.NumberFormat('zh-CN', {
    minimumFractionDigits: 0,
    maximumFractionDigits: unit === 'm2' ? 2 : 4,
  }).format(convertAreaFromM2(areaM2, unit))
}
