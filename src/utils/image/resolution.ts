type ResolutionValue = number | string | null

interface ImageResolutionValues {
  resolution?: ResolutionValue
  resolution_x?: ResolutionValue
  resolution_y?: ResolutionValue
}

function readResolution(value: ResolutionValue | undefined): number | null {
  const numeric = Number(value)
  return Number.isFinite(numeric) && numeric > 0 ? numeric : null
}

export function imageResolutionAxes(image: ImageResolutionValues): { x: number | null; y: number | null } {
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
