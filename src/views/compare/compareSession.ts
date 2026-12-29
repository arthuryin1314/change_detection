import {
  computed,
  nextTick,
  shallowRef,
  type ComputedRef,
  type ShallowRef,
} from 'vue'
import type Map from 'ol/Map.js'
import type { Coordinate } from 'ol/coordinate.js'
import type { EventsKey } from 'ol/events.js'
import { unByKey } from 'ol/Observable.js'
import { fitMapToBbox, DEFAULT_CENTER, DEFAULT_ZOOM } from '@/utils/map/openlayers'
import { imageLayerLoadError } from '@/utils/map/imageLayerError'
import { createImageMapTiles, imageMapUnavailable, type ImageMapTiles } from '@/composables/image/imageMapLayer'
import type { getImageMap } from '@/api/image/catalog'
import type { ImageRecord } from '@/types/image/catalog'

export type CompareSide = 'left' | 'right'
export type CompareMode = 'twoScreen' | 'wipe'

export interface CompareSideView {
  resetCenter: Coordinate
  resetZoom: number
  map: Map | null
  selectedImage: ImageRecord | null
  layerError: string | null
  layerLoading: boolean
  canRetryLayer: boolean
}

export interface CompareSessionView {
  mode: CompareMode
  syncEnabled: boolean
  wipeRatio: number
  left: CompareSideView
  right: CompareSideView
  comparisonCenter: Coordinate
  comparisonZoom: number
}

export interface CompareSession {
  readonly view: ComputedRef<CompareSessionView>
  attachMap(side: CompareSide, map: Map): void
  detachMap(side: CompareSide): void
  selectImage(side: CompareSide, image: ImageRecord | null): void
  retryLayer(side: CompareSide): void
  setMode(mode: CompareMode): Promise<void>
  setSyncEnabled(enabled: boolean): void
  setWipeRatio(value: number): void
  swap(): void
  reset(): void
  destroy(): void
}

export class CompareSessionError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'CompareSessionError'
  }
}

type Slot = {
  resetCenter: ShallowRef<Coordinate>
  resetZoom: ShallowRef<number>
  map: ShallowRef<Map | null>
  layer: ShallowRef<ImageMapTiles | null>
  selectedImage: ShallowRef<ImageRecord | null>
  layerError: ShallowRef<string | null>
  layerLoading: ShallowRef<boolean>
  layerEvents: EventsKey[]
  revision: number
}

function createSlot(): Slot {
  return {
    resetCenter: shallowRef<Coordinate>([...DEFAULT_CENTER]),
    resetZoom: shallowRef(DEFAULT_ZOOM),
    map: shallowRef<Map | null>(null),
    layer: shallowRef<ImageMapTiles | null>(null),
    selectedImage: shallowRef<ImageRecord | null>(null),
    layerError: shallowRef<string | null>(null),
    layerLoading: shallowRef(false),
    layerEvents: [],
    revision: 0,
  }
}

export function createCompareSession(requestMap: typeof getImageMap): CompareSession {
  const slots: Record<CompareSide, Slot> = {
    left: createSlot(),
    right: createSlot(),
  }
  const mode = shallowRef<CompareMode>('twoScreen')
  const syncEnabled = shallowRef(false)
  const wipeRatio = shallowRef(50)
  const comparisonCenter = shallowRef<Coordinate>([...DEFAULT_CENTER])
  const comparisonZoom = shallowRef(DEFAULT_ZOOM)

  let destroyed = false
  let syncing = false
  let syncListeners: EventsKey[] = []

  const view = computed<CompareSessionView>(() => ({
    mode: mode.value,
    syncEnabled: syncEnabled.value,
    wipeRatio: wipeRatio.value,
    left: {
      resetCenter: slots.left.resetCenter.value,
      resetZoom: slots.left.resetZoom.value,
      map: slots.left.map.value,
      selectedImage: slots.left.selectedImage.value,
      layerError: slots.left.layerError.value,
      layerLoading: slots.left.layerLoading.value,
      canRetryLayer: slots.left.layer.value !== null,
    },
    right: {
      resetCenter: slots.right.resetCenter.value,
      resetZoom: slots.right.resetZoom.value,
      map: slots.right.map.value,
      selectedImage: slots.right.selectedImage.value,
      layerError: slots.right.layerError.value,
      layerLoading: slots.right.layerLoading.value,
      canRetryLayer: slots.right.layer.value !== null,
    },
    comparisonCenter: comparisonCenter.value,
    comparisonZoom: comparisonZoom.value,
  }))

  function ensureActive(): void {
    if (destroyed) throw new CompareSessionError('对比会话已销毁')
  }

  function updateComparisonFromMap(map: Map): void {
    const mapView = map.getView()
    const center = mapView.getCenter()
    if (center !== undefined) comparisonCenter.value = [...center]
    const zoom = mapView.getZoom()
    if (zoom !== undefined) comparisonZoom.value = zoom
  }

  function clearSyncListeners(): void {
    if (syncListeners.length > 0) unByKey(syncListeners)
    syncListeners = []
  }

  function syncMapView(sourceSide: CompareSide, targetSide: CompareSide): void {
    if (destroyed || !syncEnabled.value || syncing) return
    const sourceMap = slots[sourceSide].map.value
    if (sourceMap === null) return
    updateComparisonFromMap(sourceMap)

    const targetMap = slots[targetSide].map.value
    if (targetMap === null) return

    const sourceView = sourceMap.getView()
    const targetView = targetMap.getView()
    const center = sourceView.getCenter()
    const zoom = sourceView.getZoom()
    if (center === undefined || zoom === undefined) return

    syncing = true
    try {
      targetView.setCenter([...center])
      targetView.setZoom(zoom)
    } finally {
      syncing = false
    }
  }

  function onViewChanged(side: CompareSide): void {
    if (destroyed) return
    const targetSide: CompareSide = side === 'left' ? 'right' : 'left'
    if (syncEnabled.value) {
      syncMapView(side, targetSide)
      return
    }
    const map = slots[side].map.value
    if (map !== null) updateComparisonFromMap(map)
  }

  function initSyncListeners(): void {
    clearSyncListeners()
    const leftMap = slots.left.map.value
    const rightMap = slots.right.map.value
    if (leftMap !== null) {
      const leftView = leftMap.getView()
      syncListeners.push(
        leftView.on('change:center', () => onViewChanged('left')),
        leftView.on('change:resolution', () => onViewChanged('left')),
      )
    }
    if (rightMap !== null) {
      const rightView = rightMap.getView()
      syncListeners.push(
        rightView.on('change:center', () => onViewChanged('right')),
        rightView.on('change:resolution', () => onViewChanged('right')),
      )
    }
  }

  function cancelFit(side: CompareSide): void {
    const map = slots[side].map.value
    if (map !== null) map.getView().cancelAnimations()
  }

  function removeLayer(side: CompareSide, dispose = true): void {
    const slot = slots[side]
    const layer = slot.layer.value
    unByKey(slot.layerEvents)
    slot.layerEvents = []
    slot.layerError.value = null
    slot.layerLoading.value = false
    if (layer === null) return
    const map = slot.map.value
    if (map !== null) map.removeLayer(layer.layer)
    if (dispose) layer.dispose()
    slot.layer.value = null
  }

  function addLayer(side: CompareSide, map: Map, layer: ImageMapTiles, loading = false): void {
    const slot = slots[side]
    slot.layer.value = layer
    const { source } = layer
    slot.layerLoading.value = loading
    slot.layerEvents = [
      source.once('tileloadstart', () => { slot.layerLoading.value = true }),
      source.on('tileloadend', () => { slot.layerLoading.value = false }),
      source.on('tileloaderror', () => {
        slot.layerLoading.value = false
        if (source.getState() === 'error') {
          removeLayer(side)
          slot.layerError.value = imageMapUnavailable
        } else if (slot.layerError.value === null) {
          slot.layerError.value = imageLayerLoadError('重试影像')
        }
      }),
    ]
    map.addLayer(layer.layer)
  }

  function retryLayer(side: CompareSide): void {
    ensureActive()
    if (slots[side].layerError.value === null || slots[side].layer.value === null) return
    removeLayer(side)
    restoreLayer(side, false)
  }

  function fitSelectedImage(
    slot: Slot,
    map: Map,
    image: ImageRecord,
    revision: number,
  ): void {
    fitMapToBbox(map, image.bbox, {
      padding: [40, 40, 40, 40],
      duration: 500,
      maxZoom: 18,
      callback: isFinished => {
        if (!isFinished || destroyed) return
        const currentImage = slot.selectedImage.value
        if (
          slot.revision !== revision
          || slot.map.value !== map
          || currentImage === null
          || currentImage.id !== image.id
        ) return
        const mapView = map.getView()
        const center = mapView.getCenter()
        const zoom = mapView.getZoom()
        if (center !== undefined && zoom !== undefined) {
          slot.resetCenter.value = [...center]
          slot.resetZoom.value = zoom
        }
        updateComparisonFromMap(map)
      },
    })
  }

  function restoreLayer(side: CompareSide, shouldFit: boolean): void {
    const slot = slots[side]
    const map = slot.map.value
    const image = slot.selectedImage.value
    if (map === null || image === null) return
    const layer = createImageMapTiles(image, requestMap)
    if (layer === null) {
      slot.layerError.value = imageMapUnavailable
      return
    }
    const revision = slot.revision
    addLayer(side, map, layer)
    if (shouldFit) fitSelectedImage(slot, map, image, revision)
  }

  function attachMap(side: CompareSide, map: Map): void {
    ensureActive()
    cancelFit(side)
    slots[side].revision += 1
    removeLayer(side)
    slots[side].map.value = map
    const otherSide: CompareSide = side === 'left' ? 'right' : 'left'
    const otherMap = slots[otherSide].map.value
    const alignToOtherMap = syncEnabled.value && otherMap !== null
    restoreLayer(side, !alignToOtherMap)
    initSyncListeners()
    if (alignToOtherMap) syncMapView(otherSide, side)
    else updateComparisonFromMap(map)
  }

  function detachMap(side: CompareSide): void {
    ensureActive()
    cancelFit(side)
    slots[side].revision += 1
    removeLayer(side)
    slots[side].map.value = null
    initSyncListeners()
    const remainingMap = side === 'left' ? slots.right.map.value : slots.left.map.value
    if (remainingMap !== null) updateComparisonFromMap(remainingMap)
  }

  function selectImage(side: CompareSide, image: ImageRecord | null): void {
    ensureActive()
    if (image === null) {
      cancelFit(side)
      slots[side].revision += 1
      removeLayer(side)
      slots[side].selectedImage.value = null
      slots[side].resetCenter.value = [...DEFAULT_CENTER]
      slots[side].resetZoom.value = DEFAULT_ZOOM
      return
    }

    const slot = slots[side]
    if (!image.layer_name && slot.selectedImage.value?.id !== image.id) {
      throw new CompareSessionError('所选影像还没有可用的地图图层')
    }
    cancelFit(side)
    slot.revision += 1
    removeLayer(side)
    slot.selectedImage.value = image
    slot.resetCenter.value = [...DEFAULT_CENTER]
    slot.resetZoom.value = DEFAULT_ZOOM
    restoreLayer(side, true)
  }

  function setMode(nextMode: CompareMode): Promise<void> {
    ensureActive()
    mode.value = nextMode
    if (nextMode === 'wipe') {
      syncEnabled.value = true
      syncMapView('left', 'right')
    }
    return nextTick().then(() => {
      if (destroyed) return
      const leftMap = slots.left.map.value
      if (leftMap !== null) leftMap.updateSize()
      const rightMap = slots.right.map.value
      if (rightMap !== null) rightMap.updateSize()
      if (nextMode === 'wipe' && mode.value === 'wipe') syncMapView('left', 'right')
    })
  }

  function setSyncEnabled(enabled: boolean): void {
    ensureActive()
    if (mode.value === 'wipe' && !enabled) return
    syncEnabled.value = enabled
    if (enabled) {
      const leftMap = slots.left.map.value
      const rightMap = slots.right.map.value
      if (leftMap !== null && rightMap !== null) syncMapView('left', 'right')
      else if (leftMap !== null) updateComparisonFromMap(leftMap)
      else if (rightMap !== null) updateComparisonFromMap(rightMap)
    }
  }

  function setWipeRatio(value: number): void {
    ensureActive()
    wipeRatio.value = Math.min(100, Math.max(0, value))
  }

  function swap(): void {
    ensureActive()
    const leftImage = slots.left.selectedImage.value
    const rightImage = slots.right.selectedImage.value
    const leftLayer = slots.left.layer.value
    const rightLayer = slots.right.layer.value
    const leftMap = slots.left.map.value
    const rightMap = slots.right.map.value
    let nextLeftLayer: ImageMapTiles | null = null
    if (leftMap !== null && rightImage !== null) {
      nextLeftLayer = rightLayer ?? (rightMap === null ? createImageMapTiles(rightImage, requestMap) : null)
    }
    let nextRightLayer: ImageMapTiles | null = null
    if (rightMap !== null && leftImage !== null) {
      nextRightLayer = leftLayer ?? (leftMap === null ? createImageMapTiles(leftImage, requestMap) : null)
    }

    cancelFit('left')
    cancelFit('right')
    slots.left.revision += 1
    slots.right.revision += 1

    const leftError = slots.left.layerError.value
    const rightError = slots.right.layerError.value
    const leftLoading = slots.left.layerLoading.value
    const rightLoading = slots.right.layerLoading.value
    removeLayer('left', nextRightLayer !== leftLayer)
    removeLayer('right', nextLeftLayer !== rightLayer)

    const leftResetCenter = slots.left.resetCenter.value
    const leftResetZoom = slots.left.resetZoom.value
    slots.left.resetCenter.value = slots.right.resetCenter.value
    slots.left.resetZoom.value = slots.right.resetZoom.value
    slots.right.resetCenter.value = leftResetCenter
    slots.right.resetZoom.value = leftResetZoom
    slots.left.selectedImage.value = rightImage
    slots.right.selectedImage.value = leftImage
    if (leftMap !== null && nextLeftLayer !== null) {
      addLayer('left', leftMap, nextLeftLayer, rightLoading)
    }
    if (rightMap !== null && nextRightLayer !== null) {
      addLayer('right', rightMap, nextRightLayer, leftLoading)
    }
    slots.left.layerError.value = rightError
    slots.right.layerError.value = leftError
  }

  function reset(): void {
    ensureActive()
    selectImage('left', null)
    selectImage('right', null)
    comparisonCenter.value = [...DEFAULT_CENTER]
    comparisonZoom.value = DEFAULT_ZOOM
    const leftMap = slots.left.map.value
    if (leftMap !== null) {
      const view = leftMap.getView()
      view.setCenter([...DEFAULT_CENTER])
      view.setZoom(DEFAULT_ZOOM)
    }
    const rightMap = slots.right.map.value
    if (rightMap !== null) {
      const view = rightMap.getView()
      view.setCenter([...DEFAULT_CENTER])
      view.setZoom(DEFAULT_ZOOM)
    }
  }

  function destroy(): void {
    if (destroyed) return
    destroyed = true
    clearSyncListeners()
    cancelFit('left')
    cancelFit('right')
    removeLayer('left')
    removeLayer('right')
    slots.left.map.value = null
    slots.right.map.value = null
    slots.left.selectedImage.value = null
    slots.right.selectedImage.value = null
  }

  return {
    view,
    attachMap,
    detachMap,
    selectImage,
    retryLayer,
    setMode,
    setSyncEnabled,
    setWipeRatio,
    swap,
    reset,
    destroy,
  }
}
