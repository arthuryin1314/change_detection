<script setup lang="ts">
import { computed } from 'vue'
import ChangeZipExport from '@/components/change/ChangeZipExport.vue'
import { useChangeZipsStore } from '@/stores/changeZips'
import type { ChangeZipItem } from '@/types/change/changeZip'
import { changeZipStatusLabels } from '@/utils/change/changeZip'

const { item, messageReason } = defineProps<{ item: ChangeZipItem; messageReason: string | null }>()
const zips = useChangeZipsStore()
const showingLatest = computed(() => {
  const latest = zips.items.get(item.result_id)
  return latest != null && latest.id > item.id
})
</script>

<template>
  <template v-if="showingLatest">
    <p class="original-zip">
      原打包任务 · {{ changeZipStatusLabels[item.status] }}
      <template v-if="item.reason !== null && item.reason !== messageReason">
        · {{ item.reason }}
      </template>
    </p>
    <p class="latest-zip">
      最新一次打包
    </p>
  </template>
  <ChangeZipExport :result-id="item.result_id" />
</template>

<style scoped>
.original-zip {
  margin-block: 0 10px;
  color: #536982;
  overflow-wrap: anywhere;
}

.latest-zip {
  margin-block: 0 6px;
  color: #536982;
  font-weight: 600;
}
</style>
