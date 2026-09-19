import { defineStore } from 'pinia'
import { ref } from 'vue'

export type MapScene = 'databasePreview' | 'identification' | 'identificationHistory' | 'compareLeft' | 'compareRight'

export interface MapViewState {
  center: [number, number]
  zoom: number
}

type MapViews = Record<MapScene, MapViewState | null>

export const useMapViewStore = defineStore('mapView', () => {
  const views = ref<MapViews>({
    databasePreview: null,
    identification: null,
    identificationHistory: null,
    compareLeft: null,
    compareRight: null,
  })

  function getView(scene: MapScene): MapViewState | null {
    return views.value[scene]
  }

  function saveView(scene: MapScene, view: MapViewState): void {
    views.value[scene] = {
      center: [...view.center],
      zoom: view.zoom,
    }
  }

  return { views, getView, saveView }
})
