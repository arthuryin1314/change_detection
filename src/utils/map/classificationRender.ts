import ImageStatic from 'ol/source/ImageStatic.js'
import type { RenderIdentificationResultParams } from '@/types/identification/results'

export interface ClassificationRenderGrid {
  crs: string
  bounds: [number, number, number, number]
}

export function buildClassificationRenderParams(
  grid: ClassificationRenderGrid,
  size: { width: number; height: number },
  classes: number[],
): RenderIdentificationResultParams {
  return {
    bbox: grid.bounds.join(','),
    srs: grid.crs,
    width: size.width,
    height: size.height,
    classes,
  }
}

export function createClassificationImageSource(url: string, grid: ClassificationRenderGrid): ImageStatic {
  return new ImageStatic({
    url,
    imageExtent: grid.bounds,
    projection: grid.crs,
    interpolate: false,
  })
}
