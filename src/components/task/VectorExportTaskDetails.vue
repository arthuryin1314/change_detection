<script setup lang="ts">
import { computed } from 'vue'
import ResultVectorExport from '@/components/result/ResultVectorExport.vue'
import { useVectorExportsStore } from '@/stores/vectorExports'
import type { VectorExportItem } from '@/types/result/vectorExport'
import { vectorStatusLabels } from '@/utils/result/vectorExport'

const { item } = defineProps<{ item: VectorExportItem }>()
const exports = useVectorExportsStore()
const latest = computed(() => exports.item(item))
const showingLatest = computed(() => latest.value !== undefined && latest.value.id > item.id)
const previousReason = computed(() => latest.value?.reason !== item.reason ? item.reason : null)
</script>

<template>
  <dl class="export-details">
    <dt>来源成果编号</dt>
    <dd>{{ item.result_id }}</dd>
    <template v-if="showingLatest">
      <dt>原导出任务</dt>
      <dd>{{ vectorStatusLabels[item.status] }} {{ previousReason }}</dd>
    </template>
  </dl>
  <p
    v-if="showingLatest"
    class="latest-export"
  >
    最新一次导出
  </p>
  <ResultVectorExport
    :key="`${item.id}:${item.status}`"
    :result-id="item.result_id"
    :source="item.source"
    :fixed-format="item.format"
  />
</template>

<style scoped>
.export-details {
  display: grid;
  grid-template-columns: max-content 1fr;
  gap: 6px 12px;
  margin-block: 12px;
}

.export-details dt {
  color: #536982;
}

.export-details dd {
  margin: 0;
  overflow-wrap: anywhere;
}

.latest-export {
  margin: 12px 0 4px;
  color: #536982;
  font-weight: 600;
}
</style>
