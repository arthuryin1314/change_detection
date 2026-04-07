<script setup>
import { computed } from 'vue'
import { useRouter } from 'vue-router'

defineOptions({
  name: 'ChangeDetectionPage',
})

const router = useRouter()
const keepAliveNames = computed(() =>
  router.getRoutes()
    .filter(r => r.meta?.keepAlive && r.meta?.componentName)
    .map(r => r.meta.componentName)
)
</script>
<template>
  <router-view v-slot="{ Component }">
    <keep-alive :include="keepAliveNames">
      <component :is="Component" />
    </keep-alive>
  </router-view>
</template>
