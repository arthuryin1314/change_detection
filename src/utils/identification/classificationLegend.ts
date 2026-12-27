export const classificationLegend = [
  { value: 'buildingStructure', id: 5, label: '房屋建筑' },
  { value: 'water', id: 1, label: '水系' },
  { value: 'planting', id: 4, label: '种植土地' },
  { value: 'forest', id: 2, label: '林地' },
  { value: 'road', id: 3, label: '道路' },
] as const

export type LegendName = typeof classificationLegend[number]['value']
