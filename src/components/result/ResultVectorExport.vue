<script setup lang="ts" generic="ResultId extends string | number">
import { onBeforeUnmount, shallowRef } from 'vue'
import type { VectorExportFormat } from '@/types/result/vectorExport'
import { getApiErrorMessage } from '@/utils/http/apiError'

const props = defineProps<{
  resultId: ResultId
  filenamePrefix: string
  downloadFile: (resultId: ResultId, format: VectorExportFormat, signal: AbortSignal) => Promise<Blob>
}>()
const format = shallowRef<VectorExportFormat>('gpkg')
const downloading = shallowRef(false)
const downloadError = shallowRef<string | null>(null)
const controller = new AbortController()

function selectFormat(event: Event): void {
  const value = (event.target as HTMLSelectElement).value
  if (value === 'gpkg' || value === 'shp') format.value = value
}

async function download(): Promise<void> {
  if (downloading.value) return
  const selected = format.value
  const resultId = props.resultId
  const { signal } = controller
  downloading.value = true
  downloadError.value = null
  try {
    const file = await props.downloadFile(resultId, selected, signal)
    if (signal.aborted) return
    const url = URL.createObjectURL(file)
    const link = document.createElement('a')
    link.href = url
    link.download = `${props.filenamePrefix}-${resultId}.${selected === 'gpkg' ? 'gpkg' : 'zip'}`
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 0)
  } catch (error) {
    if (!signal.aborted) downloadError.value = getApiErrorMessage(error, '矢量导出失败')
  } finally {
    if (!signal.aborted) downloading.value = false
  }
}

onBeforeUnmount(() => controller.abort())
</script>

<template>
  <div class="vector-export">
    <select
      :value="format"
      :disabled="downloading"
      aria-label="矢量格式"
      @change="selectFormat"
    >
      <option value="gpkg">
        GeoPackage
      </option>
      <option value="shp">
        Shapefile ZIP
      </option>
    </select>
    <button
      type="button"
      :disabled="downloading"
      @click="download"
    >
      {{ downloading ? '正在导出…' : '导出矢量' }}
    </button>
    <span
      v-if="downloadError !== null"
      class="export-error"
      role="alert"
    >{{ downloadError }}</span>
  </div>
</template>

<style scoped>
.vector-export {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}

.vector-export select,
.vector-export button {
  min-height: 32px;
  padding: 0 10px;
  border: 1px solid #dcdfe6;
  border-radius: 4px;
  background: #fff;
  color: #172033;
  font: inherit;
  font-size: 14px;
}

.vector-export button:not(:disabled) {
  cursor: pointer;
}

.vector-export button:disabled,
.vector-export select:disabled {
  color: #667085;
  cursor: wait;
}

.export-error {
  padding: 4px 8px;
  border-radius: 4px;
  background: #fef3f2;
  color: #b42318;
  font-size: 13px;
}
</style>
