<script setup lang="ts" generic="ResultId extends string | number">
import { onBeforeUnmount, shallowRef } from 'vue'
import type { VectorExportFormat } from '@/types/result/vectorExport'
import { downloadBlob } from '@/utils/file/download'
import { getDownloadError } from '@/utils/http/apiError'

const props = defineProps<{
  resultId: ResultId
  filenamePrefix: string
  disabled?: boolean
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
  if (props.disabled || downloading.value) return
  const selected = format.value
  const resultId = props.resultId
  const { signal } = controller
  downloading.value = true
  downloadError.value = null
  try {
    const file = await props.downloadFile(resultId, selected, signal)
    if (signal.aborted) return
    const extension = selected === 'gpkg' ? 'gpkg' : 'zip'
    downloadBlob(file, `${props.filenamePrefix}-${resultId}.${extension}`)
  } catch (error) {
    const failure = await getDownloadError(
      error,
      '这次没有下载到矢量文件，请稍后再点“导出矢量”。',
      '导出超时，未下载到矢量文件。大图处理可能较慢，请稍后再点“导出矢量”。',
      'download',
    )
    if (!signal.aborted && failure !== null) downloadError.value = failure.message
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
      :disabled="disabled || downloading"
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
      :disabled="disabled || downloading"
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
  cursor: not-allowed;
}

.export-error {
  padding: 4px 8px;
  border-radius: 4px;
  background: #fef3f2;
  color: #b42318;
  font-size: 13px;
}
</style>
