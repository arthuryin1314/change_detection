<script setup lang="ts">
import type { ModelVersionSummary } from '@/types/model/catalog'

defineProps<{ version: ModelVersionSummary }>()
</script>

<template>
  <div class="model-input-requirements">
    <div>{{ version.input_description }}</div>
    <small>{{ version.input_bands.length === 0 ? '模型未说明所需波段' : `所需波段 ${version.input_bands.join('、')}` }}</small>
  </div>
</template>

<style scoped>
.model-input-requirements {
  color: var(--el-text-color-regular);
  line-height: 1.5;
  overflow-wrap: anywhere;
}

small {
  display: block;
  color: var(--el-text-color-secondary);
}
</style>
