import { defineStore } from 'pinia'
import { ref } from 'vue'

export type MapScene =
  | 'databasePreview' | 'identification' | 'identificationHistory'
  | 'change' | 'changeHistory' | 'compareLeft' | 'compareRight'

export interface MapViewState {
  center: [number, number]
  zoom: number
}

export type MapViewKey = string | number

type MapViews = Record<MapScene, MapViewState | null>

function emptyViews(): MapViews {
  return {
    databasePreview: null,
    identification: null,
    identificationHistory: null,
    change: null,
    changeHistory: null,
    compareLeft: null,
    compareRight: null,
  }
}

export const useMapViewStore = defineStore('mapView', () => {
  const views = ref(emptyViews())
  const viewVersion = ref(0)
  const viewKeys = new Map<MapScene, MapViewKey | undefined>()

  function getView(scene: MapScene, key?: MapViewKey): MapViewState | null {
    if (key !== undefined && key !== viewKeys.get(scene)) return null
    return views.value[scene]
  }

  function saveView(scene: MapScene, view: MapViewState, expectedVersion: number, key?: MapViewKey): void {
    if (expectedVersion !== viewVersion.value) return
    viewKeys.set(scene, key)
    views.value[scene] = {
      center: [...view.center],
      zoom: view.zoom,
    }
  }

  function resetViews(): void {
    viewVersion.value++
    viewKeys.clear()
    views.value = emptyViews()
  }

  return { views, viewVersion, getView, saveView, resetViews }
})
