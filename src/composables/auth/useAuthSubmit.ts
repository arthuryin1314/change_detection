import { computed, onScopeDispose, readonly, shallowRef, watch } from 'vue'
import { loadRouteLocation, onBeforeRouteLeave, useRouter } from 'vue-router'
import type { RouteLocationNormalized, RouteLocationRaw } from 'vue-router'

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

  return { submitting: readonly(submitting), run, invalidate }
}

export function useAuthPageNavigation(invalidate: () => void) {
  const router = useRouter()
  const pushing = shallowRef(false)
  const destination = shallowRef<RouteLocationNormalized>()
  const leaving = computed(() => pushing.value || destination.value !== undefined)
  let homeLoad: ReturnType<typeof loadRouteLocation> | undefined

  watch(leaving, active => {
    if (active) invalidate()
  }, { flush: 'sync' })
  onBeforeRouteLeave(to => { destination.value = to })

  function finish(to: RouteLocationNormalized) {
    if (destination.value === to) destination.value = undefined
  }

  onScopeDispose(router.afterEach(finish))
  onScopeDispose(router.onError((_error, to) => finish(to)))

  async function preloadHome() {
    try {
      if (!homeLoad) {
        const home = router.resolve('/')
        const redirect = home.matched.at(-1)?.redirect
        homeLoad = loadRouteLocation(typeof redirect === 'string' ? router.resolve(redirect) : home)
      }
      await homeLoad
    } catch {
      // 预加载失败时，由认证成功后的正式导航加载路由组件。
    } finally {
      homeLoad = undefined
    }
  }

  async function leave(to: RouteLocationRaw) {
    if (leaving.value) return
    pushing.value = true
    try {
      await router.push(to)
    } finally {
      pushing.value = false
    }
  }

  return { leaving, leave, preloadHome }
}
