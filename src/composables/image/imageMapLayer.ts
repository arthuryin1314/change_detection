import { getHeight, getWidth, type Extent } from 'ol/extent.js'
import ImageLayer from 'ol/layer/Image.js'
import TileLayer from 'ol/layer/Tile.js'
import ImageSource from 'ol/source/Image.js'
import ImageTileSource from 'ol/source/ImageTile.js'
import { createXYZ } from 'ol/tilegrid.js'
import type { getImageMap } from '@/api/image/catalog'
import type { ImageRecord } from '@/types/image/catalog'
import { getRequestError } from '@/utils/http/apiError'
import { projectImageBbox } from '@/utils/map/openlayers'

const projection = 'EPSG:3857'
const tileSize = 256
const tileGrid = createXYZ({ tileSize })
const maxImageSize = 2048

export const imageMapUnavailable = '这张影像的地图已失效或当前账号无权查看，请重新选择影像。'

export function imageMapPublishing(image: ImageRecord | null): image is ImageRecord & { map_status: 'pending' | 'publishing' } {
  return image?.map_status === 'pending' || image?.map_status === 'publishing'
}

export interface ImageMapTiles {
  layer: TileLayer<ImageTileSource>
  source: ImageTileSource
  dispose(): void
}

function createImageLoader(image: ImageRecord, request: typeof getImageMap, onUnavailable: () => void) {
  const layerName = image.layer_name
  if (!layerName || (image.map_status !== undefined && image.map_status !== 'ready')) return null
  const target = { id: image.id, layer_name: layerName, content_version: image.content_version }
  const controller = new AbortController()
  const signal = controller.signal

  async function load(bbox: Extent, width: number, height: number): Promise<HTMLImageElement> {
    signal.throwIfAborted()
    let blob: Blob
    try {
      blob = await request(target, { bbox, width, height }, signal)
    } catch (cause) {
      const status = getRequestError(cause).status
      if (!signal.aborted && (status === 403 || status === 404 || status === 409)) {
        controller.abort()
        onUnavailable()
      }
      throw cause
    }

    signal.throwIfAborted()
    const image = new Image()
    const url = URL.createObjectURL(blob)
    const cancelDecode = () => image.removeAttribute('src')
    signal.addEventListener('abort', cancelDecode, { once: true })
    try {
      image.src = url
      await image.decode()
      signal.throwIfAborted()
      return image
    } finally {
      signal.removeEventListener('abort', cancelDecode)
      URL.revokeObjectURL(url)
    }
  }

  return { load, abort: () => controller.abort() }
}

export function createImageMapTiles(image: ImageRecord, request: typeof getImageMap, opacity = 1): ImageMapTiles | null {
  const loader = createImageLoader(image, request, () => { source.setState('error') })
  if (loader === null) return null
  const source = new ImageTileSource({
    projection,
    tileGrid,
    wrapX: false,
    loader: (z, x, y) => loader.load(tileGrid.getTileCoordExtent([z, x, y]), tileSize, tileSize),
  })
  const layer = new TileLayer({ source, opacity, extent: projectImageBbox(image.bbox, projection) })
  return {
    layer,
    source,
    dispose() {
      loader.abort()
      layer.dispose()
      source.dispose()
    },
  }
}

export function createImageMapViewport(image: ImageRecord, request: typeof getImageMap) {
  const loader = createImageLoader(image, request, () => { source.setState('error') })
  if (loader === null) return null
  const source = new ImageSource({
    projection,
    loader: async (bbox, resolution, pixelRatio) => {
      const spanX = getWidth(bbox)
      const spanY = getHeight(bbox)
      const pixelSize = Math.max(resolution / pixelRatio, Math.max(spanX, spanY) / maxImageSize)
      const width = Math.max(1, Math.round(spanX / pixelSize))
      const height = Math.max(1, Math.round(spanY / pixelSize))
      const image = await loader.load(bbox, width, height)
      // The resolution already describes each returned image pixel, including on HiDPI displays.
      return { image, resolution: [spanX / width, spanY / height], pixelRatio: 1 }
    },
  })
  const layer = new ImageLayer({ source, opacity: 0.9 })
  return {
    layer,
    source,
    dispose() {
      loader.abort()
      layer.dispose()
      source.dispose()
    },
  }
}
