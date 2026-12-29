import Map from 'ol/Map.js'
import View, { type FitOptions } from 'ol/View.js'
import { defaults as defaultControls } from 'ol/control/defaults.js'
import type { Coordinate } from 'ol/coordinate.js'
import type { Extent } from 'ol/extent.js'
import TileLayer from 'ol/layer/Tile.js'
import { fromLonLat, transformExtent, type ProjectionLike } from 'ol/proj.js'
import XYZ from 'ol/source/XYZ.js'
import type { ImageRecord } from '@/types/image/catalog'

export const DEFAULT_CENTER = fromLonLat([104, 35])
export const DEFAULT_ZOOM = 4

type ImageBbox = ImageRecord['bbox'] | string | undefined

export interface CreateOpenLayersMapOptions {
  center?: Coordinate
  zoom?: number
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

export function fitMapToBbox(map: Map, bbox: ImageBbox, options: FitOptions = {}): void {
  fitViewToBbox(map.getView(), bbox, options)
}

export function projectImageBbox(bbox: ImageBbox, projection: ProjectionLike): Extent | undefined {
  const values = typeof bbox === 'string'
    ? bbox.split(',').map(value => value.trim() === '' ? NaN : Number(value))
    : bbox
  if (values == null || values.length !== 4) return
  const [west, south, east, north] = values as [number, number, number, number]
  if (!(-180 <= west && west < east && east <= 180 && -90 <= south && south < north && north <= 90)) return
  return transformExtent([west, south, east, north], 'EPSG:4326', projection)
}

export function fitViewToBbox(view: View, bbox: ImageBbox, options: FitOptions = {}): void {
  const extent = projectImageBbox(bbox, view.getProjection())
  if (extent === undefined) return
  view.fit(extent, {
    padding: [40, 40, 40, 40],
    duration: 500,
    maxZoom: 16,
    ...options,
  })
}
