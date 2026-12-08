import ImageStatic from 'ol/source/ImageStatic.js'
import type { RenderIdentificationResultParams } from '@/types/identificationResult'

export interface ClassificationRenderGrid {
  crs: string
  bounds: [number, number, number, number]
}

export function requestClassificationPng(
  render: (resultId: string, params: RenderIdentificationResultParams) => Promise<Blob>,
  resultId: string,
  grid: ClassificationRenderGrid,
  size: { width: number; height: number },
  classes: number[],
): Promise<Blob> {
  return render(resultId, {
    bbox: grid.bounds.join(','),
    srs: grid.crs,
    ...size,
    classes,
  })
}

export function createClassificationImageSource(url: string, grid: ClassificationRenderGrid): ImageStatic {
  return new ImageStatic({
    url,
    imageExtent: grid.bounds,
    projection: grid.crs,
    interpolate: false,
  })
}
