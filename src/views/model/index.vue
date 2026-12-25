<script setup lang="ts">
import { computed } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import ModelCatalogPanel from './components/ModelCatalogPanel.vue'

defineOptions({ name: 'ModelDatabasePage' })

const route = useRoute()
const router = useRouter()
const messageVersion = computed(() => {
  if (route.name !== 'modelDatabase') return null
  const { modelId, versionId } = route.query
  if (typeof modelId !== 'string' || typeof versionId !== 'string') return null
  const model = Number(modelId)
  const version = Number(versionId)
  return Number.isSafeInteger(model) && model > 0 && Number.isSafeInteger(version) && version > 0
    ? { modelId: model, versionId: version }
    : null
})

function clearMessageVersion(): void {
  if (messageVersion.value === null) return
  const query = { ...route.query }
  delete query.modelId
  delete query.versionId
  void router.replace({ query })
}
</script>

<template>
  <ModelCatalogPanel
    :message-version="messageVersion"
    @message-version-opened="clearMessageVersion"
  />
</template>
