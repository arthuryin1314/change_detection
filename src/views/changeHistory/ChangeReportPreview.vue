<script setup lang="ts">
import { onBeforeUnmount, ref } from 'vue'
import { getChangeHistoryReport, type ChangeReportUnit } from '@/api/changeResults'
import { getApiErrorMessage } from '@/utils/apiError'

const props = defineProps<{ resultId: number; unit: ChangeReportUnit }>()
const visible = ref(false)
const loading = ref(false)
const error = ref<string | null>(null)
const blobUrl = ref<string | null>(null)
let requestId = 0

function release(): void {
  if (blobUrl.value !== null) {
    URL.revokeObjectURL(blobUrl.value)
    blobUrl.value = null
  }
}
async function open(): Promise<void> {
  const currentRequestId = ++requestId
  loading.value = true
  error.value = null
  visible.value = true
  release()
  try {
    const data = await getChangeHistoryReport(props.resultId, props.unit)
    if (currentRequestId !== requestId) return
    const blob = data.type === 'application/pdf' ? data : new Blob([data], { type: 'application/pdf' })
    blobUrl.value = URL.createObjectURL(blob)
    visible.value = true
  } catch (cause) {
    if (currentRequestId === requestId) {
      error.value = getApiErrorMessage(cause, '生成 PDF 报告失败')
      visible.value = true
    }
  } finally {
    if (currentRequestId === requestId) { loading.value = false }
  }
}
function close(): void {
  requestId += 1
  visible.value = false
  release()
}
onBeforeUnmount(close)
defineExpose({ open, loading, error })
</script>

<template>
  <el-dialog v-model="visible" title="PDF 报告预览" width="min(1100px, 92vw)" @closed="release">
    <el-alert v-if="error" :title="error" type="error" :closable="false" />
    <div v-else-if="loading" class="pdf-loading" role="status">正在生成 PDF 报告，请稍候…</div>
    <div v-else-if="blobUrl" class="pdf-frame">
      <iframe :src="blobUrl" title="PDF 报告预览" />
    </div>
    <template #footer>
      <a v-if="blobUrl" class="download-link" :href="blobUrl" download="变化检测报告.pdf">导出 PDF</a>
      <el-button @click="close">关闭</el-button>
    </template>
  </el-dialog>
</template>

<style scoped>
.pdf-frame { height: 70vh; }
.pdf-loading { display: grid; min-height: 240px; place-items: center; color: #667085; }
iframe { width: 100%; height: 100%; border: 0; }
.download-link { margin-right: 12px; color: #2563eb; }
</style>
