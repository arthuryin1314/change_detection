type ResolutionValue = number | string | null

interface ImageResolutionValues {
  resolution?: ResolutionValue
  resolution_x?: ResolutionValue
  resolution_y?: ResolutionValue
}

function readResolution(value: ResolutionValue | undefined): string | null {
  if (typeof value === 'number') return Number.isFinite(value) && value > 0 ? String(value) : null
  const text = value?.trim()
  if (!text || !/^(?:\d+(?:\.\d+)?|\.\d+)$/u.test(text)) return null
  const [integer, fraction = ''] = text.split('.')
  const whole = integer.replace(/^0+/u, '') || '0'
  const decimals = fraction.replace(/0+$/u, '')
  if (decimals) return `${whole}.${decimals}`
  return whole === '0' ? null : whole
}

export function imageResolutionAxes(image: ImageResolutionValues): { x: string | null; y: string | null } {
  const x = readResolution(image.resolution_x)
  const y = readResolution(image.resolution_y)
  if (x !== null || y !== null) return { x, y }
  const legacy = readResolution(image.resolution)
  return { x: legacy, y: legacy }
}

export function formatImageResolution(image: ImageResolutionValues): string {
  const { x, y } = imageResolutionAxes(image)
  if (x === null || y === null) return '未记录'
  return `${x === y ? x : `${x} × ${y}`} 米/像素`
}
