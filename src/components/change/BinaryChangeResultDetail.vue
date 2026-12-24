<script setup lang="ts">
import { shallowRef, useSlots, useTemplateRef, watch } from 'vue'
import {
  exportBinaryChangeVector,
  getBinaryChangePreview,
  getBinaryChangeRaster,
  getBinaryChangeResult,
} from '@/api/change/binary'
import ResultVectorExport from '@/components/result/ResultVectorExport.vue'
import type { BinaryChangeResult } from '@/types/change/binary'
import { usePreferencesStore } from '@/stores/preferences'
import { downloadBlob } from '@/utils/file/download'
import { getDownloadError, getRequestError, parseRequestErrorBody } from '@/utils/http/apiError'
import { AREA_UNIT_LABELS, convertAreaFromM2, formatAreaFromM2 } from '@/utils/result/areaUnits'
import ChangeReportPreview from '@/components/change/ChangeReportPreview.vue'

const { taskId } = defineProps<{ taskId: string }>()

interface ReadError {
  message: string
  unavailable: boolean
  retryable: boolean
}

const slots = useSlots()
const result = shallowRef<BinaryChangeResult | null>(null)
const preview = shallowRef<string | null>(null)
const resultError = shallowRef<ReadError | null>(null)
const previewError = shallowRef<ReadError | null>(null)
const retryCount = shallowRef(0)
const downloadError = shallowRef<string | null>(null)
const downloading = shallowRef(false)
const reportPreview = useTemplateRef<InstanceType<typeof ChangeReportPreview>>('reportPreview')
const formatter = new Intl.NumberFormat('zh-CN')
const preferences = usePreferencesStore()
const percentFormatter = new Intl.NumberFormat('zh-CN', { style: 'percent', maximumFractionDigits: 2 })
let controller: AbortController

function formatArea(areaM2: number): string {
  const areaUnit = preferences.areaUnit
  const area = convertAreaFromM2(areaM2, areaUnit)
  const minimum = areaUnit === 'm2' ? 0.01 : 0.0001
  const value = area > 0 && area < minimum ? `<${minimum}` : formatAreaFromM2(areaM2, areaUnit)
  return `${value} ${AREA_UNIT_LABELS[areaUnit]}`
}

function formatChangeRatio(ratio: number): string {
  return ratio > 0 && ratio < 0.0001 ? '<0.01%' : percentFormatter.format(ratio)
}

function getPreviewWidth({ width, height }: BinaryChangeResult['artifact']): string {
  const longestSide = Math.max(width, height)
  const minPreviewSize = 420
  return longestSide < minPreviewSize ? `${minPreviewSize * width / longestSide}px` : 'auto'
}

function openReport(): void {
  if (reportPreview.value !== null) void reportPreview.value.open()
}

function describeReadError(error: unknown, isPreview: boolean): ReadError | null {
  const problem = isPreview ? '变化图暂时打不开。' : '暂时无法读取这次检测的结果。'
  const failure = getRequestError(error, problem, 'request')
  if (failure.kind === 'cancelled' || failure.notified) return null
  if (failure.data?.error_code === 'ARTIFACT_UNAVAILABLE') {
    const next = slots['unavailable-actions']
      ? '如需重新检测，请点“重新分析”，再选择影像和模型。'
      : '如需重新检测，请核对影像和模型后点“开始检测”。'
    const unavailable = isPreview
      ? '结果文件缺失或无法读取，变化图打不开。已显示的信息仍可查看。'
      : '检测结果文件缺失或无法读取。'
    return {
      message: unavailable + next,
      unavailable: true,
      retryable: false,
    }
  }
  if (['server', 'business', 'session-expired'].includes(failure.kind) && failure.message !== problem) {
    const reason = failure.message.replace(/[。！]$/, '')
    return { message: `${problem}${reason}。`, unavailable: false, retryable: false }
  }
  const label = isPreview ? '重试变化图' : slots['unavailable-actions'] ? '刷新' : '重试读取结果'
  let message: string
  if (failure.kind === 'network') {
    message = isPreview
      ? '网络已断开，变化图暂时打不开。已显示的信息仍可查看。网络恢复后，请点“重试变化图”。'
      : `网络已断开，无法读取检测结果。网络恢复后，请点“${label}”。`
  } else if (failure.kind === 'timeout') {
    message = isPreview
      ? '变化图加载超时，已显示的信息仍可查看。请稍后点“重试变化图”。'
      : `读取检测结果超时，请稍后点“${label}”。`
  } else {
    message = isPreview
      ? '变化图暂时打不开，其他检测信息仍可查看。请稍后点“重试变化图”。'
      : `${problem}请稍后点“${label}”。`
  }
  return { message, unavailable: false, retryable: true }
}

async function loadPreview(id: string, signal: AbortSignal): Promise<void> {
  previewError.value = null
  try {
    const image = await getBinaryChangePreview(id, signal)
    if (!signal.aborted) preview.value = URL.createObjectURL(image)
  } catch (error) {
    await parseRequestErrorBody(error)
    if (!signal.aborted) previewError.value = describeReadError(error, true)
  }
}

function retryPreview(): void {
  if (previewError.value?.retryable === true) void loadPreview(taskId, controller.signal)
}

watch([() => taskId, retryCount], async ([id], _previous, onCleanup) => {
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
    if (!signal.aborted) resultError.value = describeReadError(error, false)
    return
  }
  await loadPreview(id, signal)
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
    downloadBlob(raster, `binary-change-${id}.tif`)
  } catch (error) {
    const failure = await getDownloadError(error, '这次没有下载到 GeoTIFF，请稍后再点“下载 GeoTIFF”。')
    if (!signal.aborted && failure !== null) downloadError.value = failure.message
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
    <template v-if="resultError !== null">
      <p role="alert">
        {{ resultError.message }}
      </p>
      <slot
        v-if="resultError.unavailable"
        name="unavailable-actions"
      />
      <el-button
        v-else-if="resultError.retryable && !$slots['unavailable-actions']"
        @click="retryCount += 1"
      >
        重试读取结果
      </el-button>
    </template>
    <p
      v-else-if="result === null"
      role="status"
    >
      正在读取检测结果…
    </p>
    <template v-else>
      <header class="result-header">
        <h2>二值变化检测结果</h2>
        <div class="result-actions">
          <el-button
            type="primary"
            plain
            @click="openReport"
          >
            预览 PDF 报告
          </el-button>
          <el-button
            type="primary"
            plain
            :loading="downloading"
            @click="download"
          >
            下载 GeoTIFF
          </el-button>
          <ResultVectorExport
            :key="result.task_id"
            :result-id="result.task_id"
            filename-prefix="binary-change"
            :download-file="exportBinaryChangeVector"
          />
        </div>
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
      <p
        v-if="result.changed_area_m2 === null"
        role="status"
      >
        检测已完成，影像坐标信息无法用于计算变化面积。请核对原影像的坐标系和分辨率。
      </p>
      <dl
        v-else
        class="result-metadata"
        aria-label="变化统计"
      >
        <div>
          <dt>变化面积</dt>
          <dd>{{ formatArea(result.changed_area_m2) }}</dd>
        </div>
        <div>
          <dt>两期共同有效面积</dt>
          <dd>{{ formatArea(result.valid_area_m2) }}</dd>
        </div>
        <div>
          <dt>变化占比</dt>
          <dd>{{ formatChangeRatio(result.change_ratio) }}</dd>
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
      <template v-if="previewError !== null">
        <p role="alert">
          {{ previewError.message }}
        </p>
        <slot
          v-if="previewError.unavailable"
          name="unavailable-actions"
        />
        <el-button
          v-else-if="previewError.retryable"
          @click="retryPreview"
        >
          重试变化图
        </el-button>
      </template>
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
          :style="{ width: getPreviewWidth(result.artifact) }"
          alt="二值变化图，黑色表示未变化，白色表示发生变化，蓝色棋盘格表示无有效数据"
        >
      </div>
      <ChangeReportPreview
        :key="result.task_id"
        ref="reportPreview"
        :result-id="result.task_id"
        :unit="preferences.areaUnit"
      />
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

.result-actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  flex-wrap: wrap;
  gap: 8px;
  margin-inline-start: auto;
}

.result-actions :deep(.el-button) {
  margin-left: 0;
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
  height: auto;
  max-width: 100%;
  max-height: 520px;
  object-fit: contain;
  image-rendering: pixelated;
}

@media (max-width: 520px) {
  .binary-result {
    padding: 8px;
  }

  .result-image-wrap {
    padding: 2px;
  }
}
</style>
