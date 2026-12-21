import { defineStore } from 'pinia'
import { shallowReactive } from 'vue'
import { getProductionModels } from '@/api/model/productionCatalog'
import type { ModelBusiness } from '@/types/model/catalog'
import type { ProductionCatalog } from '@/types/model/productionCatalog'

const businesses = ['land-cover', 'binary-change'] as const

export const useModelCatalogStore = defineStore('modelCatalog', () => {
  const catalogs = shallowReactive<Record<ModelBusiness, ProductionCatalog>>({
    'land-cover': { models: [], status: 'idle' },
    'binary-change': { models: [], status: 'idle' },
  })
  const requests = new Map<ModelBusiness, Promise<void>>()
  const readers: Record<ModelBusiness, number> = { 'land-cover': 0, 'binary-change': 0 }

  function refresh(business: ModelBusiness): Promise<void> {
    const pending = requests.get(business)
    if (pending !== undefined) return pending

    const models = catalogs[business].models
    catalogs[business] = { models, status: 'loading' }
    const isCurrent = () => requests.get(business) === request
    const request = getProductionModels(business, isCurrent)
      .then(items => {
        if (isCurrent()) catalogs[business] = { models: items, status: 'ready' }
      })
      .catch(error => {
        if (!isCurrent()) return
        catalogs[business] = { models, status: 'error', error }
      })
      .finally(() => {
        if (isCurrent()) requests.delete(business)
      })
    requests.set(business, request)
    return request
  }

  function invalidate(business: ModelBusiness): void {
    requests.delete(business)
    catalogs[business] = { models: [], status: 'idle' }
  }

  function reset(): void {
    for (const business of businesses) invalidate(business)
  }

  function refreshAfterProductionChange(): void {
    reset()
    for (const business of businesses) {
      if (readers[business] > 0) void refresh(business)
    }
  }

  function subscribe(business: ModelBusiness): () => void {
    readers[business]++
    return () => {
      readers[business]--
      if (readers[business] === 0 && requests.has(business)) invalidate(business)
    }
  }

  return { catalogs, refresh, refreshAfterProductionChange, reset, subscribe }
})
