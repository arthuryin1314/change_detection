<script setup lang="ts">
import { computed, shallowRef, useTemplateRef, watch } from 'vue'
import {
  checkBinaryChangeResult,
  getBinaryChangePreview,
  getBinaryChangeRaster,
  getBinaryChangeResult,
} from '@/api/change/binary'
import ResultVectorExport from '@/components/result/ResultVectorExport.vue'
import type { BinaryChangeResult } from '@/types/change/binary'
import { usePreferencesStore } from '@/stores/preferences'
import { useUsersStore } from '@/stores/users'
import { isUnavailableBinaryRasterStatus } from '@/utils/change/binaryRasterStatus'
import { downloadBlob } from '@/utils/file/download'
import { getDownloadError, getRequestError, parseRequestErrorBody } from '@/utils/http/apiError'
import { resultModelVersionLabels } from '@/utils/model/resultModel'
import { AREA_UNIT_LABELS, convertAreaFromM2, formatAreaFromM2 } from '@/utils/result/areaUnits'
import ChangeReportPreview from '@/components/change/ChangeReportPreview.vue'
import BinaryChangeRepairPanel from '@/components/change/BinaryChangeRepairPanel.vue'

const { taskId } = defineProps<{ taskId: string }>()

interface ReadError {
  message: string
  retryable: boolean
}

const result = shallowRef<BinaryChangeResult | null>(null)
const preview = shallowRef<string | null>(null)
const resultError = shallowRef<ReadError | null>(null)
const previewError = shallowRef<ReadError | null>(null)
const resultRefresh = shallowRef({ manual: false, count: 0 })
const checking = shallowRef(false)
const downloadError = shallowRef<string | null>(null)
const downloading = shallowRef(false)
const reportPreview = useTemplateRef<InstanceType<typeof ChangeReportPreview>>('reportPreview')
const formatter = new Intl.NumberFormat('zh-CN')
const preferences = usePreferencesStore()
const users = useUsersStore()
const percentFormatter = new Intl.NumberFormat('zh-CN', { style: 'percent', maximumFractionDigits: 2 })
const resultReadProblem = '暂时无法读取这次检测的结果。'
const previewReadProblem = '变化图暂时打不开。'
const rasterAvailable = computed(() => result.value?.raster_status === 'available')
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

function getPreviewWidth({ width, height }: NonNullable<BinaryChangeResult['artifact']>): string {
  const longestSide = Math.max(width, height)
  const minPreviewSize = 420
  return longestSide < minPreviewSize ? `${minPreviewSize * width / longestSide}px` : 'auto'
}

function openReport(): void {
  if (rasterAvailable.value && !checking.value && reportPreview.value !== null) void reportPreview.value.open()
}

function recheck(): void {
  if (!checking.value) resultRefresh.value = { manual: true, count: resultRefresh.value.count + 1 }
}

function reloadResult(historyUnavailable?: true): void {
  if (historyUnavailable) result.value = null
  resultRefresh.value = { manual: false, count: resultRefresh.value.count + 1 }
}

function releasePreview(): void {
  if (preview.value === null) return
  URL.revokeObjectURL(preview.value)
  preview.value = null
}

function applyRasterFailure({ data, message }: Pick<ReturnType<typeof getRequestError>, 'data' | 'message'>): boolean {
  if (data?.error_code !== 'ARTIFACT_UNAVAILABLE' || result.value === null) return false
  const status = data.raster_status
  if (!isUnavailableBinaryRasterStatus(status)) return false
  result.value = {
    ...result.value,
    raster_status: status,
    raster_message: message,
    preview_url: null,
    raster_url: null,
    report_url: null,
  }
  releasePreview()
  return true
}

function describeReadError(failure: ReturnType<typeof getRequestError>, isPreview: boolean): ReadError | null {
  const problem = isPreview ? previewReadProblem : resultReadProblem
  if (failure.kind === 'cancelled' || failure.notified) return null
  if (['server', 'business', 'session-expired'].includes(failure.kind) && failure.message !== problem) {
    const reason = failure.message.replace(/[。！]$/, '')
    return { message: `${problem}${reason}。`, retryable: false }
  }
  const label = isPreview ? '重试变化图' : '重新检查'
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
  return { message, retryable: true }
}

function currentRead(id: string, session: number, signal: AbortSignal): boolean {
  return !signal.aborted && session === users.sessionVersion && id === taskId
}

async function loadPreview(id: string, session: number, signal: AbortSignal): Promise<void> {
  previewError.value = null
  try {
    const image = await getBinaryChangePreview(id, signal)
    if (currentRead(id, session, signal) && rasterAvailable.value) preview.value = URL.createObjectURL(image)
  } catch (error) {
    await parseRequestErrorBody(error)
    if (!currentRead(id, session, signal)) return
    const failure = getRequestError(error, previewReadProblem, 'request')
    if (!failure.notified && !applyRasterFailure(failure)) previewError.value = describeReadError(failure, true)
  }
}

function retryPreview(): void {
  if (previewError.value?.retryable === true) void loadPreview(taskId, users.sessionVersion, controller.signal)
}

watch([() => taskId, () => users.sessionVersion, resultRefresh], async (
  [id, session, refresh], [previousId, previousSession], onCleanup,
) => {
  const taskController = new AbortController()
  controller = taskController
  const { signal } = taskController
  onCleanup(() => {
    taskController.abort()
    releasePreview()
  })
  if (id !== previousId || session !== previousSession) result.value = null
  resultError.value = null
  previewError.value = null
  downloadError.value = null
  downloading.value = false

  checking.value = true
  try {
    const detail = refresh.manual && result.value !== null
      ? await checkBinaryChangeResult(id, signal)
      : await getBinaryChangeResult(id, signal)
    if (!currentRead(id, session, signal)) return
    result.value = detail
  } catch (error) {
    if (currentRead(id, session, signal)) {
      const failure = getRequestError(error, resultReadProblem, 'request')
      if (failure.status === 403 || failure.status === 404 || failure.status === 410) result.value = null
      resultError.value = describeReadError(failure, false)
    }
    return
  } finally {
    if (currentRead(id, session, signal)) checking.value = false
  }
  if (rasterAvailable.value) await loadPreview(id, session, signal)
}, { immediate: true })

async function download(): Promise<void> {
  if (!rasterAvailable.value || checking.value || downloading.value) return
  const { signal } = controller
  const id = taskId
  const session = users.sessionVersion
  downloading.value = true
  downloadError.value = null
  try {
    const raster = await getBinaryChangeRaster(id, signal)
    if (!currentRead(id, session, signal) || !rasterAvailable.value) return
    downloadBlob(raster, `binary-change-${id}.tif`)
  } catch (error) {
    const failure = await getDownloadError(error, '这次没有下载到 GeoTIFF，请稍后再点“下载 GeoTIFF”。')
    if (currentRead(id, session, signal) && failure !== null && !applyRasterFailure(failure)) downloadError.value = failure.message
  } finally {
    if (currentRead(id, session, signal)) downloading.value = false
  }
}
</script>

<template>
  <section
    class="binary-result"
    aria-label="二值变化检测结果"
  >
    <template v-if="result === null && resultError !== null">
      <p role="alert">
        {{ resultError.message }}
      </p>
      <el-button
        v-if="resultError.retryable"
        @click="recheck"
      >
        重新检查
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
            :loading="checking"
            @click="recheck"
          >
            重新检查
          </el-button>
          <el-button
            type="primary"
            plain
            :disabled="!rasterAvailable || checking"
            @click="openReport"
          >
            预览 PDF 报告
          </el-button>
          <el-button
            type="primary"
            plain
            :disabled="!rasterAvailable || checking"
            :loading="downloading"
            @click="download"
          >
            下载 GeoTIFF
          </el-button>
          <ResultVectorExport
            :key="`${users.sessionVersion}:${result.task_id}`"
            :result-id="result.task_id"
            :refresh-revision="resultRefresh.count"
            source="binary_change"
            :submission-unavailable-reason="rasterAvailable ? null : '变化图文件暂不可用，不能生成新矢量。'"
          />
        </div>
      </header>
      <BinaryChangeRepairPanel
        :key="`${users.sessionVersion}:${result.task_id}`"
        :result="result"
        :checking="checking"
        @result-changed="reloadResult"
      />
      <p
        v-if="resultError !== null"
        role="alert"
      >
        {{ resultError.message }}
      </p>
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
          <dt>任务编号</dt>
          <dd>{{ result.task_id }}</dd>
        </div>
        <div>
          <dt>前期影像</dt>
          <dd>
            {{ result.source.before.name }}
            <span class="capture-date">{{ result.source.before.capture_date ?? '拍摄日期未记录' }}</span>
          </dd>
        </div>
        <div>
          <dt>后期影像</dt>
          <dd>
            {{ result.source.after.name }}
            <span class="capture-date">{{ result.source.after.capture_date ?? '拍摄日期未记录' }}</span>
          </dd>
        </div>
        <div>
          <dt>检测模型</dt>
          <dd>{{ result.source.model.name }}</dd>
        </div>
        <div>
          <dt>实际版本</dt>
          <dd>
            {{ result.source.model.version }}<template v-if="result.original_version_status != null">
              · {{ resultModelVersionLabels[result.original_version_status] }}
            </template>
          </dd>
        </div>
        <div>
          <dt>判定阈值</dt>
          <dd>{{ result.source.model.threshold }}</dd>
        </div>
        <template v-if="result.artifact !== null">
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
        </template>
      </dl>
      <p
        v-if="rasterAvailable && result.changed_area_m2 === null"
        role="status"
      >
        检测已完成，影像坐标信息无法用于计算变化面积。请核对原影像的坐标系和分辨率。
      </p>
      <dl
        class="result-metadata"
        aria-label="变化统计"
      >
        <div>
          <dt>变化面积</dt>
          <dd>{{ result.changed_area_m2 === null ? '未知' : formatArea(result.changed_area_m2) }}</dd>
        </div>
        <div>
          <dt>两期共同有效面积</dt>
          <dd>{{ result.valid_area_m2 === null ? '未知' : formatArea(result.valid_area_m2) }}</dd>
        </div>
        <div>
          <dt>变化占比</dt>
          <dd>{{ result.change_ratio === null ? '未知' : formatChangeRatio(result.change_ratio) }}</dd>
        </div>
      </dl>
      <template v-if="rasterAvailable && (resultError === null || preview !== null)">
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
          <el-button
            v-if="previewError.retryable"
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
          v-else-if="result.artifact !== null"
          class="result-image-wrap"
        >
          <img
            class="result-image"
            :src="preview"
            :style="{ width: getPreviewWidth(result.artifact) }"
            alt="二值变化图，黑色表示未变化，白色表示发生变化，蓝色棋盘格表示无有效数据"
          >
        </div>
      </template>
      <ChangeReportPreview
        v-if="rasterAvailable"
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

.capture-date {
  display: block;
  margin-top: 2px;
  color: #475569;
  font-size: 13px;
  white-space: nowrap;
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

.unchanged {
  background: #000;
}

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
