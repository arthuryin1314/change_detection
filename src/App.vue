<script setup lang="ts">
import { onMounted, onScopeDispose } from 'vue'
import { useRouter } from 'vue-router'
import { useUsersStore } from '@/stores/users'

const users = useUsersStore()
const router = useRouter()
const browser = typeof window === 'undefined' ? undefined : window

function handleStorage(event: StorageEvent) {
  if (users.endExternallyChangedSession(event)) void router.replace('/login')
}

onMounted(() => browser?.addEventListener('storage', handleStorage))
onScopeDispose(() => browser?.removeEventListener('storage', handleStorage))
</script>

<template>
  <router-view v-slot="{ Component, route }">
    <component
      :is="Component"
      v-if="route.matched[0]?.name !== 'Layout' || users.token"
      :key="route.matched[0]?.name === 'Layout' ? users.sessionVersion : undefined"
    />
  </router-view>
</template>

<style scoped></style>
