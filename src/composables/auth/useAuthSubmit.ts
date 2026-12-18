import { onScopeDispose, shallowRef, watch } from 'vue'

export function useAuthSubmit(...dependencies: (() => unknown)[]) {
  const submitting = shallowRef(false)
  let version = 0
  let disposed = false

  function invalidate() {
    version++
    submitting.value = false
  }

  if (dependencies.length) watch(dependencies, invalidate, { flush: 'sync' })
  onScopeDispose(() => {
    disposed = true
    invalidate()
  })

  async function run(action: (isCurrent: () => boolean) => Promise<void>) {
    if (disposed || submitting.value) return
    const attempt = version
    const isCurrent = () => attempt === version
    submitting.value = true
    try {
      await action(isCurrent)
    } finally {
      if (isCurrent()) submitting.value = false
    }
  }

  return { submitting, run, invalidate }
}
