<script setup lang="ts">
import { computed } from 'vue'
import { useRouter } from 'vue-router'

defineOptions({
  name: 'ChangeDetectionPage',
})

const router = useRouter()
const keepAliveNames = computed(() =>
  router.getRoutes()
    .map(r => r.meta.componentName)
    .filter((name): name is string => Boolean(name))
)
</script>
<template>
  <router-view v-slot="{ Component }">
    <keep-alive :include="keepAliveNames">
      <component :is="Component" />
    </keep-alive>
  </router-view>
</template>
