<script setup lang="ts">
import { computed, onDeactivated, shallowRef } from 'vue'
import { getBinaryChangeReport } from '@/api/change/binary'
import { getChangeReport } from '@/api/change/classification'
import type { AreaUnit } from '@/types/common'
import { useChangeReport } from '@/composables/report/useChangeReport'

const props = defineProps<{ resultId: number | string; unit: AreaUnit }>()
const visible = shallowRef(false)
const report = useChangeReport<number | string>({
  api: {
    getReport(resultId, unit, signal, onStatus) {
      return typeof resultId === 'string'
        ? getBinaryChangeReport(resultId, unit, signal, onStatus)
        : getChangeReport(resultId, unit, signal, onStatus)
    },
  },
})
const reportError = computed(() => report.error.value)
const reportLoading = computed(() => report.isLoading.value)
const reportProgressText = computed(() => {
  if (report.taskStatus.value?.state === 'waiting') {
    return '正在等待服务器空闲以生成 PDF 报告。资源空出后会自动继续。'
  }
  if (report.taskStatus.value?.state === 'running') return '正在生成 PDF 报告。'
  return '正在等待服务器回应 PDF 报告请求。'
})
const reportUrl = computed(() => report.blobUrl.value)
const filename = computed(() => {
  const resultId = report.resultId.value ?? props.resultId
  if (typeof resultId === 'string') return `二值变化检测报告-${resultId}.pdf`
  const unit = report.unit.value ?? props.unit
  return `变化检测报告-${resultId}-${unit}.pdf`
})

async function open(): Promise<void> {
  visible.value = true
  await report.open(props.resultId, props.unit)
}

function close(): void {
  visible.value = false
  report.close()
}

function retry(): void {
  void report.retry()
}

onDeactivated(close)

defineExpose({
  open,
  loading: reportLoading,
  error: reportError,
})
</script>

<template>
  <el-dialog
    v-model="visible"
    title="PDF 报告预览"
    width="min(1100px, 92vw)"
    @close="close"
  >
    <el-alert
      v-if="reportError"
      :title="reportError"
      type="error"
      :closable="false"
    />
    <div
      v-else-if="reportLoading"
      class="pdf-loading"
      role="status"
    >
      <p>{{ reportProgressText }}</p>
      <p>请留在本页接收报告。如果离开，可到“变化检测历史”找到这条结果，重新打开 PDF 预览。</p>
    </div>
    <div
      v-else-if="reportUrl"
      class="pdf-frame"
    >
      <iframe
        :src="reportUrl"
        title="PDF 报告预览"
      />
    </div>
    <template #footer>
      <el-button
        v-if="reportError"
        @click="retry"
      >
        重试
      </el-button>
      <el-button
        v-if="reportUrl"
        class="download-link"
        link
        @click="report.download(filename)"
      >
        导出 PDF
      </el-button>
      <el-button @click="close">
        关闭
      </el-button>
    </template>
  </el-dialog>
</template>

<style scoped>
.pdf-frame {
  height: 70vh;
}

.pdf-loading {
  display: grid;
  align-content: center;
  justify-items: center;
  min-height: 240px;
  color: #667085;
}

iframe {
  width: 100%;
  height: 100%;
  border: 0;
}

.download-link {
  margin-right: 12px;
  color: #2563eb;
}
</style>
