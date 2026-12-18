<script setup lang="ts">
import { useUsersStore } from '@/stores/users'

const users = useUsersStore()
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
