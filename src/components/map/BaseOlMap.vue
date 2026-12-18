<script setup lang="ts">
import 'ol/ol.css'
import { nextTick, onActivated, onBeforeUnmount, onMounted, shallowRef } from 'vue'
import { unByKey } from 'ol/Observable.js'
import type Map from 'ol/Map.js'
import type { Coordinate } from 'ol/coordinate.js'
import type { EventsKey } from 'ol/events.js'
import { useMapViewStore, type MapScene } from '@/stores/mapView'
import {
  createOpenLayersMap,
  DEFAULT_CENTER,
  DEFAULT_ZOOM,
} from '@/utils/map/openlayers'

const props = withDefaults(defineProps<{
  scene: MapScene
  initialCenter?: Coordinate
  initialZoom?: number
}>(), {
  initialCenter: () => [...DEFAULT_CENTER],
  initialZoom: DEFAULT_ZOOM,
})

const emit = defineEmits<{
  ready: [map: Map]
  destroyed: []
}>()

const target = shallowRef<HTMLElement | null>(null)
const mapInstance = shallowRef<Map | null>(null)
const mapViewStore = useMapViewStore()
const viewVersion = mapViewStore.viewVersion
let moveEndKey: EventsKey | null = null

onMounted(() => {
  if (!target.value) return

  const savedView = mapViewStore.getView(props.scene)
  const map = createOpenLayersMap(target.value, {
    center: savedView?.center ?? props.initialCenter,
    zoom: savedView?.zoom ?? props.initialZoom,
  })
  mapInstance.value = map
  moveEndKey = map.on('moveend', () => {
    const center = map.getView().getCenter()
    const zoom = map.getView().getZoom()
    if (!center || zoom == null) return

    mapViewStore.saveView(props.scene, {
      center: [center[0], center[1]],
      zoom,
    }, viewVersion)
  })
  emit('ready', map)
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
