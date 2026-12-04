<script setup lang="ts">
import { shallowRef, watch } from 'vue'
import {
  getBinaryChangePreview,
  getBinaryChangeRaster,
  getBinaryChangeResult,
} from '@/api/binaryChangeTasks'
import type { BinaryChangeResult } from '@/types/binaryChange'
import { getApiErrorMessage } from '@/utils/apiError'

const { taskId } = defineProps<{ taskId: string }>()

const result = shallowRef<BinaryChangeResult | null>(null)
const preview = shallowRef<string | null>(null)
const resultError = shallowRef<string | null>(null)
const previewError = shallowRef<string | null>(null)
const downloadError = shallowRef<string | null>(null)
const downloading = shallowRef(false)
const formatter = new Intl.NumberFormat('zh-CN')
let controller: AbortController

watch(() => taskId, async (id, _previous, onCleanup) => {
  const taskController = new AbortController()
  controller = taskController
  const { signal } = taskController
  onCleanup(() => {
    taskController.abort()
    if (preview.value !== null) URL.revokeObjectURL(preview.value)
  })
  result.value = null
  preview.value = null
  resultError.value = null
  previewError.value = null
  downloadError.value = null
  downloading.value = false

  try {
    const detail = await getBinaryChangeResult(id, signal)
    if (signal.aborted) return
    result.value = detail
  } catch (error) {
    if (!signal.aborted) resultError.value = getApiErrorMessage(error, '读取二值检测结果失败')
    return
  }

  try {
    const image = await getBinaryChangePreview(id, signal)
    if (!signal.aborted) preview.value = URL.createObjectURL(image)
  } catch (error) {
    if (!signal.aborted) previewError.value = getApiErrorMessage(error, '读取二值变化图失败')
  }
}, { immediate: true })

async function download(): Promise<void> {
  if (downloading.value) return
  const { signal } = controller
  const id = taskId
  downloading.value = true
  downloadError.value = null
  try {
    const raster = await getBinaryChangeRaster(id, signal)
    if (signal.aborted) return
    const url = URL.createObjectURL(raster)
    const link = document.createElement('a')
    link.href = url
    link.download = `binary-change-${id}.tif`
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 0)
  } catch (error) {
    if (!signal.aborted) downloadError.value = getApiErrorMessage(error, '下载 GeoTIFF 失败')
  } finally {
    if (!signal.aborted) downloading.value = false
  }
}
</script>

<template>
  <section
    class="binary-result"
    aria-label="二值变化检测结果"
  >
    <p
      v-if="resultError !== null"
      role="alert"
    >
      {{ resultError }}
    </p>
    <p
      v-else-if="result === null"
      role="status"
    >
      正在读取检测结果…
    </p>
    <template v-else>
      <header class="result-header">
        <h2>二值变化检测结果</h2>
        <el-button
          type="primary"
          plain
          :loading="downloading"
          @click="download"
        >
          下载 GeoTIFF
        </el-button>
      </header>
      <p
        v-if="downloadError !== null"
        role="alert"
      >
        {{ downloadError }}
      </p>
      <p
        v-if="result.changed_pixels === 0"
        class="result-status"
        role="status"
      >
        检测完成，未发现变化（0 个图斑）
      </p>
      <dl class="result-metadata">
        <div>
          <dt>前期影像</dt>
          <dd>{{ result.source.before.name }}</dd>
        </div>
        <div>
          <dt>后期影像</dt>
          <dd>{{ result.source.after.name }}</dd>
        </div>
        <div>
          <dt>检测模型</dt>
          <dd>{{ result.source.model.name }}</dd>
        </div>
        <div>
          <dt>实际版本</dt>
          <dd>{{ result.source.model.version }}</dd>
        </div>
        <div>
          <dt>判定阈值</dt>
          <dd>{{ result.source.model.threshold }}</dd>
        </div>
        <div>
          <dt>两期共同有效范围</dt>
          <dd>{{ formatter.format(result.artifact.valid_pixels) }} 个像素</dd>
        </div>
        <div>
          <dt>栅格尺寸</dt>
          <dd>{{ result.artifact.width }} × {{ result.artifact.height }}</dd>
        </div>
        <div>
          <dt>坐标系与 NoData</dt>
          <dd>{{ result.artifact.crs }} · {{ result.artifact.nodata }}</dd>
        </div>
      </dl>
      <ul
        class="result-legend"
        aria-label="二值变化图图例"
      >
        <li><span class="swatch unchanged" />黑色：未变化</li>
        <li><span class="swatch changed" />白色：发生变化</li>
        <li><span class="swatch nodata" />蓝色棋盘格：无有效数据</li>
      </ul>
      <p
        v-if="previewError !== null"
        role="alert"
      >
        {{ previewError }}
      </p>
      <p
        v-else-if="preview === null"
        role="status"
      >
        正在加载二值变化图…
      </p>
      <div
        v-else
        class="result-image-wrap"
      >
        <img
          class="result-image"
          :src="preview"
          alt="二值变化图，黑色表示未变化，白色表示发生变化，蓝色棋盘格表示无有效数据"
        >
      </div>
    </template>
  </section>
</template>

<style scoped>
.binary-result {
  min-width: 0;
  padding: 22px;
  border: 1px solid #dbe3ee;
  border-radius: 16px;
  background: #fff;
}

.result-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 12px;
}

.result-header h2 {
  margin: 0;
  font-size: 20px;
}

.result-status {
  color: var(--el-color-success-dark-2);
}

.result-metadata {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 170px), 1fr));
  gap: 14px 20px;
  margin: 16px 0;
}

.result-metadata dt {
  color: #475569;
  font-size: 13px;
}

.result-metadata dd {
  margin: 4px 0 0;
  overflow-wrap: anywhere;
}

.result-legend {
  display: flex;
  flex-wrap: wrap;
  gap: 8px 16px;
  margin: 16px 0 10px;
  padding: 0;
  list-style: none;
  font-size: 14px;
}

.swatch {
  display: inline-block;
  box-sizing: border-box;
  width: 24px;
  height: 24px;
  margin-right: 8px;
  border: 1px solid #94a3b8;
  border-radius: 3px;
  vertical-align: middle;
}

.unchanged { background: #000; }
.changed {
  border: 2px solid #475569;
  background: #fff;
}

.nodata,
.result-image {
  background: conic-gradient(#557da6 25%, #cfe5fa 0 50%, #557da6 0 75%, #cfe5fa 0) 0 0 / 16px 16px;
}

.result-image-wrap {
  display: flex;
  justify-content: center;
  overflow: hidden;
  padding: 12px;
  border: 1px solid #dbe3ee;
  border-radius: 8px;
  background: #f1f5f9;
}

.result-image {
  display: block;
  max-width: 100%;
  max-height: 520px;
  object-fit: contain;
  image-rendering: pixelated;
}
</style>
