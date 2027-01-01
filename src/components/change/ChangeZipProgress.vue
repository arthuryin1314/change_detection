<script setup lang="ts">
import type { ChangeZipItem } from '@/types/change/changeZip'
import { changeZipStatusLabels } from '@/utils/change/changeZip'

const { item } = defineProps<{ item: ChangeZipItem }>()
</script>

<template>
  <span class="zip-progress">
    <span>{{ changeZipStatusLabels[item.status] }} · {{ item.progress }}%</span>
    <progress
      aria-label="ZIP 压缩进度"
      :value="item.progress"
      max="100"
    />
  </span>
</template>

<style scoped>
.zip-progress {
  display: grid;
  gap: 4px;
  width: min(100%, 300px);
  color: #465d76;
  font-size: 13px;
}

.zip-progress progress {
  width: 100%;
  height: 12px;
  accent-color: #2867b4;
}
</style>
