import { shallowRef, watch } from 'vue'

export function useAccountFieldError<T extends object>(model: () => T, fields: (keyof T & string)[]) {
  const error = shallowRef<{ field: string; message: string }>()

  function clearFieldError() {
    error.value = undefined
  }

  for (const field of fields) {
    watch(() => model()[field], () => {
      if (error.value?.field === field) clearFieldError()
    }, { flush: 'sync' })
  }

  function showFieldError(field: string | undefined, message: string) {
    if (field === undefined || !fields.some(allowed => allowed === field)) return false
    error.value = { field, message }
    return true
  }

  function fieldError(field: keyof T) {
    return error.value?.field === field ? error.value.message : undefined
  }

  return { fieldError, showFieldError, clearFieldError }
}
