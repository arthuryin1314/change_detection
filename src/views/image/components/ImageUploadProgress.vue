<script setup lang="ts">
import { computed } from 'vue'
import type { ImageUploadProgress, ImageUploadSession } from '@/types/image/uploads'

const props = defineProps<{ receipt: ImageUploadSession | null; progress: ImageUploadProgress | null }>()
const bytes = new Intl.NumberFormat('zh-CN')
const size = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 2 })
const date = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'medium', hour12: false })
const units = ['B', 'KB', 'MB', 'GB', 'TB'] as const
const activeReceipt = computed(() => {
  const { receipt } = props
  return receipt !== null && ['uploading', 'paused', 'awaiting_confirmation'].includes(receipt.status) ? receipt : null
})
const percentage = computed(() => activeReceipt.value === null ? 0
  : Math.floor(100 * activeReceipt.value.uploadedBytes / activeReceipt.value.fileSize))
const message = computed(() => {
  const { progress } = props
  const task = progress?.taskStatus
  if (task?.state === 'waiting' && task.reason === 'upload') {
    return '服务器正忙，有影像分片在排队。轮到后会自动上传，请暂时留在本页。'
  }
  if (task?.state === 'waiting' && task.reason === 'disk') {
    return '服务器正在保存其他影像，本次保存已排队。传输已完成，等待保存确认。轮到后会自动继续，请暂时留在本页。'
  }
  if (progress?.phase === 'hashing') return '正在检查影像文件，请暂时留在本页。'
  if (activeReceipt.value?.status === 'awaiting_confirmation' && progress?.phase === 'uploading') {
    return '传输已完成，等待保存确认。请暂时留在本页。'
  }
  if (progress?.phase === 'saving') {
    return activeReceipt.value?.status === 'awaiting_confirmation'
      ? '传输已完成，等待保存确认。正在保存影像，请暂时留在本页。'
      : '正在保存影像，请暂时留在本页。'
  }
  return progress?.phase === 'uploading' ? '正在上传影像，请暂时留在本页。' : ''
})

function formatSize(value: number): string {
  const unit = value < 1000 ? 0 : Math.min(units.length - 1, Math.floor(Math.log10(value) / 3))
  return `${size.format(value / 1000 ** unit)} ${units[unit]}`
}
</script>

<template>
  <section
    v-if="activeReceipt !== null || progress !== null"
    class="upload-progress"
    aria-label="影像传输进度"
  >
    <template v-if="activeReceipt !== null">
      <el-progress :percentage="percentage" />
      <div :title="`${bytes.format(activeReceipt.uploadedBytes)} B / ${bytes.format(activeReceipt.fileSize)} B`">
        已传 {{ formatSize(activeReceipt.uploadedBytes) }} / {{ formatSize(activeReceipt.fileSize) }}
      </div>
      <div v-if="activeReceipt.expiresAt !== null">
        续传有效至 <time :datetime="activeReceipt.expiresAt">{{ date.format(new Date(activeReceipt.expiresAt)) }}</time>
      </div>
    </template>
    <div
      v-if="message"
      role="status"
    >
      {{ message }}
    </div>
  </section>
</template>

<style scoped>
.upload-progress {
  display: grid;
  gap: 6px;
  font-size: 13px;
  color: var(--el-text-color-regular);
}
</style>
