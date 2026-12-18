import Map from 'ol/Map.js'
import View, { type FitOptions } from 'ol/View.js'
import { defaults as defaultControls } from 'ol/control/defaults.js'
import type { Coordinate } from 'ol/coordinate.js'
import TileLayer from 'ol/layer/Tile.js'
import { fromLonLat, transformExtent } from 'ol/proj.js'
import XYZ from 'ol/source/XYZ.js'
import type { ImageRecord } from '@/types/image/catalog'

export const DEFAULT_CENTER = fromLonLat([104, 35])
export const DEFAULT_ZOOM = 4

export interface CreateOpenLayersMapOptions {
  center?: Coordinate
  zoom?: number
}

export interface WmsConfig {
  serviceUrl: string
  params: Record<string, string | boolean>
}

export function createOpenLayersMap(
  target: HTMLElement,
  options: CreateOpenLayersMapOptions = {},
): Map {
  const key = import.meta.env.VITE_TIANDITU_KEY || ''
  const createTiandituLayer = (layer: 'vec' | 'cva') => new TileLayer({
    source: new XYZ({
      url: `https://t0.tianditu.gov.cn/${layer}_w/wmts`
        + '?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0'
        + `&LAYER=${layer}&STYLE=default&TILEMATRIXSET=w&FORMAT=tiles`
        + '&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}'
        + `&tk=${key}`,
    }),
  })

  return new Map({
    target,
    controls: defaultControls({
      attribution: false,
      rotate: false,
      zoom: false,
    }),
    layers: [createTiandituLayer('vec'), createTiandituLayer('cva')],
    view: new View({
      center: options.center ?? DEFAULT_CENTER,
      zoom: options.zoom ?? DEFAULT_ZOOM,
    }),
  })
}

export function parseWmsConfig(
  image: Pick<ImageRecord, 'wms_url' | 'layer_name'> | null | undefined,
): WmsConfig | null {
  const rawUrl = image?.wms_url?.trim()
  if (!rawUrl) return null

  let parsedUrl: URL
  try {
    parsedUrl = new URL(rawUrl, window.location.origin)
  } catch {
    return null
  }

  const query = (name: string) => {
    for (const [key, value] of parsedUrl.searchParams) {
      if (key.toUpperCase() === name) return value
    }
    return null
  }
  const rawLayers = query('LAYERS') || image?.layer_name?.trim()
  if (!rawLayers) return null

  const layers = rawLayers
    .split(',')
    .map(layer => layer.includes(':') ? layer : `change-detection:${layer}`)
    .join(',')
  const geoserverIndex = parsedUrl.pathname.indexOf('/geoserver')

  return {
    serviceUrl: geoserverIndex >= 0
      ? parsedUrl.pathname.slice(geoserverIndex)
      : parsedUrl.pathname,
    params: {
      LAYERS: layers,
      FORMAT: query('FORMAT') || 'image/png',
      TRANSPARENT: query('TRANSPARENT') ?? true,
    },
  }
}

export function fitMapToBbox(
  map: Map,
  bbox: ImageRecord['bbox'] | string | null | undefined,
  options: FitOptions = {},
): void {
  fitViewToBbox(map.getView(), bbox, options)
}

export function fitViewToBbox(
  view: View,
  bbox: ImageRecord['bbox'] | string | null | undefined,
  options: FitOptions = {},
): void {
  const values = (Array.isArray(bbox) ? bbox : bbox?.split(',') ?? []).map(Number)
  if (
    values.length !== 4
    || values.some(value => !Number.isFinite(value))
  ) return

  const extent = values as [number, number, number, number]
  if (extent[2] <= extent[0] || extent[3] <= extent[1]) return

  view.fit(transformExtent(extent, 'EPSG:4326', view.getProjection()), {
    padding: [40, 40, 40, 40],
    duration: 500,
    maxZoom: 16,
    ...options,
  })
}
