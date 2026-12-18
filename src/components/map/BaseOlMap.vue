<script setup lang="ts">
import 'ol/ol.css'
import { nextTick, onActivated, onBeforeUnmount, onMounted, shallowRef } from 'vue'
import { unByKey } from 'ol/Observable.js'
import type Map from 'ol/Map.js'
import type { Coordinate } from 'ol/coordinate.js'
import type { EventsKey } from 'ol/events.js'
import { useMapViewStore, type MapScene, type MapViewKey } from '@/stores/mapView'
import {
  createOpenLayersMap,
  DEFAULT_CENTER,
  DEFAULT_ZOOM,
} from '@/utils/map/openlayers'

const props = withDefaults(defineProps<{
  scene: MapScene
  viewKey?: MapViewKey | null
  initialCenter?: Coordinate
  initialZoom?: number
}>(), {
  viewKey: undefined,
  initialCenter: () => [...DEFAULT_CENTER],
  initialZoom: DEFAULT_ZOOM,
})

const emit = defineEmits<{
  ready: [map: Map, restored: boolean]
  destroyed: []
}>()

const target = shallowRef<HTMLElement | null>(null)
const mapInstance = shallowRef<Map | null>(null)
const mapViewStore = useMapViewStore()
const viewVersion = mapViewStore.viewVersion
let moveEndKey: EventsKey | null = null

onMounted(() => {
  if (!target.value) return

  const savedView = props.viewKey === null ? null : mapViewStore.getView(props.scene, props.viewKey)
  const map = createOpenLayersMap(target.value, {
    center: savedView?.center ?? props.initialCenter,
    zoom: savedView?.zoom ?? props.initialZoom,
  })
  mapInstance.value = map
  const view = map.getView()
  let previousCenter = view.getCenter()
  let previousZoom = view.getZoom()
  moveEndKey = map.on('moveend', () => {
    const { scene, viewKey } = props
    if (viewKey === null) return
    const center = view.getCenter()
    const zoom = view.getZoom()
    if (!center || zoom == null) return
    if (zoom === previousZoom && center[0] === previousCenter?.[0] && center[1] === previousCenter[1]) return
    previousCenter = center
    previousZoom = zoom

    mapViewStore.saveView(scene, {
      center: [center[0], center[1]],
      zoom,
    }, viewVersion, viewKey)
  })
  emit('ready', map, savedView !== null)
})

onActivated(() => {
  nextTick(() => mapInstance.value?.updateSize())
})

onBeforeUnmount(() => {
  if (moveEndKey) unByKey(moveEndKey)
  moveEndKey = null
  mapInstance.value?.setTarget(undefined)
  mapInstance.value = null
  emit('destroyed')
})
</script>

<template>
  <div
    ref="target"
    class="base-ol-map"
  />
</template>

<style scoped>
.base-ol-map {
  width: 100%;
  height: 100%;
}
</style>
