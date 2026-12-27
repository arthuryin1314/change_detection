import { computed, shallowRef } from 'vue'
import type Map from 'ol/Map.js'
import ImageLayer from 'ol/layer/Image.js'
import type ImageStatic from 'ol/source/ImageStatic.js'
import type { renderIdentificationResult } from '@/api/identification/results'
import { classificationLegend, type LegendName } from '@/utils/identification/classificationLegend'
import {
  buildClassificationRenderParams,
  classificationRenderError,
  createClassificationImageSource,
  type ClassificationRenderGrid,
} from '@/utils/map/classificationRender'

interface ClassificationDisplayTarget {
  resultId: string
  grid: ClassificationRenderGrid
  size: { width: number; height: number }
}

export function useClassificationDisplay(
  renderResult: typeof renderIdentificationResult,
  initialOpacity: number,
  objectUrls = {
    createObjectUrl: (image: Blob) => URL.createObjectURL(image),
    revokeObjectUrl: (url: string) => URL.revokeObjectURL(url),
  },
) {
  const checkedLegends = shallowRef<LegendName[]>(classificationLegend.map(item => item.value))
  const opacity = shallowRef(initialOpacity)
  const error = shallowRef<string | null>(null)
  const rendering = shallowRef(false)
  const overlay = shallowRef<{ layer: ImageLayer<ImageStatic>; url: string } | null>(null)
  let map: Map | null = null
  let target: ClassificationDisplayTarget | null = null
  let controller: AbortController | null = null

  const view = computed(() => ({
    checkedLegends: checkedLegends.value,
    opacity: opacity.value,
    error: error.value,
    rendering: rendering.value && checkedLegends.value.length > 0,
    showingPrevious: overlay.value !== null && (rendering.value || error.value !== null),
  }))

  function removeOverlay(): void {
    const current = overlay.value
    if (current === null) return
    map?.removeLayer(current.layer)
    objectUrls.revokeObjectUrl(current.url)
    overlay.value = null
  }

  function attachMap(next: Map | null): void {
    if (map === next) return
    const current = overlay.value
    if (current !== null) map?.removeLayer(current.layer)
    map = next
    if (current !== null) map?.addLayer(current.layer)
  }

  function clear(): void {
    controller?.abort()
    controller = null
    target = null
    error.value = null
    rendering.value = false
    removeOverlay()
  }

  function renderOverlay(blob: Blob, grid: ClassificationRenderGrid): void {
    const url = objectUrls.createObjectUrl(blob)
    const source = createClassificationImageSource(url, grid)
    const current = overlay.value
    if (current !== null) {
      // OpenLayers keeps the rendered image on this layer while the new source loads.
      current.layer.setSource(source)
      overlay.value = { layer: current.layer, url }
      objectUrls.revokeObjectUrl(current.url)
      return
    }

    const layer = new ImageLayer<ImageStatic>({ source, opacity: opacity.value, zIndex: 10 })
    overlay.value = { layer, url }
    map?.addLayer(layer)
  }

  async function render(): Promise<void> {
    if (target === null || controller !== null || checkedLegends.value.length === 0) return
    const { resultId, grid, size } = target
    const request = new AbortController()
    const { signal } = request
    controller = request
    rendering.value = true
    try {
      // The checkbox state is also the pending selection. After each request, only read its latest value.
      let selection: LegendName[]
      do {
        selection = checkedLegends.value
        const classes = classificationLegend.filter(item => selection.includes(item.value)).map(item => item.id)
        if (classes.length === 0) return
        try {
          const blob = await renderResult(resultId, buildClassificationRenderParams(grid, size, classes), signal)
          if (signal.aborted || selection !== checkedLegends.value) continue
          renderOverlay(blob, grid)
          error.value = null
        } catch (cause) {
          if (signal.aborted || selection !== checkedLegends.value) continue
          const message = classificationRenderError(cause, '分类图')
          if (message !== null) error.value = message
        }
      } while (!signal.aborted && selection !== checkedLegends.value)
    } finally {
      if (controller === request) {
        controller = null
        rendering.value = false
      }
    }
  }

  function show(next: ClassificationDisplayTarget): Promise<void> {
    clear()
    target = next
    return render()
  }

  function setCheckedLegends(values: readonly string[]): void {
    const next = classificationLegend.filter(item => values.includes(item.value)).map(item => item.value)
    const previous = checkedLegends.value
    if (next.length === previous.length && next.every((value, index) => value === previous[index])) return
    checkedLegends.value = next
    error.value = null
    if (next.length === 0) removeOverlay()
    void render()
  }

  function setOpacity(value: number): void {
    opacity.value = value
    overlay.value?.layer.setOpacity(value)
  }

  function retry(): Promise<void> {
    return error.value === null ? Promise.resolve() : render()
  }

  return { view, attachMap, clear, show, setCheckedLegends, setOpacity, retry }
}
