import { defineStore } from 'pinia'
import { ref } from 'vue'

export type MapScene =
  | 'databasePreview' | 'identification' | 'identificationHistory'
  | 'change' | 'changeHistory' | 'compareLeft' | 'compareRight'

export interface MapViewState {
  center: [number, number]
  zoom: number
}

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

  function getView(scene: MapScene): MapViewState | null {
    return views.value[scene]
  }

  function saveView(scene: MapScene, view: MapViewState, expectedVersion: number): void {
    if (expectedVersion !== viewVersion.value) return
    views.value[scene] = {
      center: [...view.center],
      zoom: view.zoom,
    }
  }

  function resetViews(): void {
    viewVersion.value++
    views.value = emptyViews()
  }

  return { views, viewVersion, getView, saveView, resetViews }
})
