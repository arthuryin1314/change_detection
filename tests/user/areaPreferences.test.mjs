import assert from 'node:assert/strict'
import test from 'node:test'
import { createPinia, disposePinia } from 'pinia'
import { createPersistedState } from 'pinia-plugin-persistedstate'
import { createSSRApp, nextTick } from 'vue'
import { installTestStorage } from '../support/webStorage.mjs'
import { createTestServer } from '../support/vite.mjs'

const server = await createTestServer({
  plugins: [{
    name: 'area-preferences-network-boundary',
    load(id) {
      if (id.endsWith('/utils/http/request.ts')) return 'export default {}'
    },
  }],
})
test.after(() => server.close())

const alice = { id: 41, username: 'Alice', telNum: '13800000001', is_admin: false, phone_verified: true }
const bob = { ...alice, id: 42, username: 'Bob', telNum: '13800000002' }

test('面积偏好随当前账号切换，刷新和重新登录后恢复，无效旧值使用公顷', async context => {
  const { entries, storage } = installTestStorage(context)

  const { usePreferencesStore } = await server.ssrLoadModule('/src/stores/preferences.ts')
  const { useUsersStore } = await server.ssrLoadModule('/src/stores/users.ts')
  function openApp() {
    const pinia = createPinia().use(createPersistedState({ storage }))
    createSSRApp({}).use(pinia)
    context.after(() => disposePinia(pinia))
    return { users: useUsersStore(pinia), preferences: usePreferencesStore(pinia) }
  }
  const { users, preferences } = openApp()
  assert.equal(preferences.areaUnit, 'ha')
  preferences.setAreaUnit('km2')
  assert.equal(preferences.areaUnit, 'ha')

  users.startSession({ token: 'first-token', userInfo: alice }, users.sessionVersion)
  preferences.setAreaUnit('m2')
  assert.equal(preferences.areaUnit, 'm2')
  await nextTick()
  assert.equal(openApp().preferences.areaUnit, 'm2')

  users.startSession({ token: 'second-token', userInfo: bob }, users.sessionVersion)
  assert.equal(preferences.areaUnit, 'ha')
  preferences.setAreaUnit('km2')
  assert.equal(preferences.areaUnit, 'km2')
  users.endSession(users.sessionVersion)
  assert.equal(preferences.areaUnit, 'ha')
  preferences.setAreaUnit('m2')
  users.startSession({ token: 'second-login', userInfo: bob }, users.sessionVersion)
  assert.equal(preferences.areaUnit, 'km2')
  users.startSession({ token: 'first-login', userInfo: alice }, users.sessionVersion)
  assert.equal(preferences.areaUnit, 'm2')

  // 模拟当前版本无法显示的旧偏好。
  const preferenceEntry = [...entries].find(([key, value]) => key !== 'users' && value === 'm2')
  assert.ok(preferenceEntry)
  storage.setItem(preferenceEntry[0], 'acres')
  await nextTick()
  assert.equal(openApp().preferences.areaUnit, 'ha')
})
