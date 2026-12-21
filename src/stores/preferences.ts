import { defineStore } from 'pinia'
import { computed, shallowRef, watch } from 'vue'
import { useUsersStore } from '@/stores/users'
import type { AreaUnit } from '@/types/common'

const defaultAreaUnit: AreaUnit = 'ha'

export const usePreferencesStore = defineStore('preferences', () => {
  const users = useUsersStore()
  const areaUnit = shallowRef<AreaUnit>(defaultAreaUnit)
  const storageKey = computed(() => users.token && users.userInfo !== null
    ? `preferences:area-unit:${users.userInfo.id}`
    : null)

  watch(storageKey, key => {
    const saved = key === null ? null : globalThis.localStorage?.getItem(key)
    areaUnit.value = saved === 'm2' || saved === 'km2' ? saved : defaultAreaUnit
  }, { immediate: true, flush: 'sync' })

  function setAreaUnit(unit: AreaUnit): void {
    const key = storageKey.value
    if (key === null) return
    globalThis.localStorage?.setItem(key, unit)
    areaUnit.value = unit
  }

  return { areaUnit, setAreaUnit }
})
