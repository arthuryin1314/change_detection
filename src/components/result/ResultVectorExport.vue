<script setup lang="ts">
import { computed, onActivated, onDeactivated, shallowRef, watch } from 'vue'
import { useVectorExportsStore } from '@/stores/vectorExports'
import type { VectorExportFormat, VectorExportRequest, VectorExportSource } from '@/types/result/vectorExport'
import { getRequestError } from '@/utils/http/apiError'
import { vectorExportPending, vectorFileSize, vectorFormatLabels, vectorStatusLabels } from '@/utils/result/vectorExport'

const { resultId, source, fixedFormat = null, submissionUnavailableReason = null, refreshRevision = 0 } = defineProps<{
  resultId: string | number
  source: VectorExportSource
  fixedFormat?: VectorExportFormat | null
  submissionUnavailableReason?: string | null
  refreshRevision?: number
}>()
const exports = useVectorExportsStore()
const format = shallowRef<VectorExportFormat>('gpkg')
const query = computed(() => ({ source, result_id: String(resultId), format: fixedFormat ?? format.value }))
const lookup = shallowRef<{ query: VectorExportRequest; error: string | null; sourceUnavailable: boolean } | null>(null)
const actionError = shallowRef<{ query: VectorExportRequest; message: string } | null>(null)
const busy = shallowRef<'submitting' | 'downloading' | null>(null)
const visible = shallowRef(true)
const refreshing = shallowRef(false)
const refreshCount = shallowRef(0)

const snapshot = computed(() => lookup.value?.query === query.value ? lookup.value : null)
const item = computed(() => exports.item(query.value))
const status = computed(() => item.value?.status)
const pending = computed(() => status.value !== undefined && vectorExportPending(status.value))
const canAct = computed(() => snapshot.value?.error === null && busy.value === null
  && !refreshing.value && !pending.value && (status.value === 'ready' || submissionUnavailableReason === null))
const buttonText = computed(() => {
  if (busy.value === 'submitting') return '正在提交…'
  if (busy.value === 'downloading') return '正在打开下载…'
  if (status.value === 'ready') return '下载矢量'
  if (status.value === 'failed') return '重试导出'
  if (status.value === 'expired' || status.value === 'unavailable') return '重新导出'
  return '导出矢量'
})

watch([query, visible, refreshCount, () => refreshRevision], ([requested, shown], _, onCleanup) => {
  if (!shown) return
  const controller = new AbortController()
  onCleanup(() => controller.abort())
  refreshing.value = true
  void exports.lookup(requested, controller.signal).then(() => {
    if (!controller.signal.aborted) lookup.value = { query: requested, error: null, sourceUnavailable: false }
  }).catch(cause => {
    if (controller.signal.aborted) return
    const failure = getRequestError(cause, '暂时无法查询矢量导出状态，请稍后再试。')
    if (failure.kind === 'cancelled') return
    const sourceUnavailable = failure.status === 403 || failure.status === 404
    lookup.value = {
      query: requested,
      error: sourceUnavailable ? '来源结果已不可查看，无法导出矢量。' : failure.message,
      sourceUnavailable,
    }
  }).finally(() => {
    if (!controller.signal.aborted) refreshing.value = false
  })
}, { immediate: true })

function refresh(): void {
  refreshCount.value++
}

const expiresAt = computed(() => item.value?.status === 'ready' ? item.value.expires_at : null)
watch([expiresAt, visible], ([until, shown], _, onCleanup) => {
  if (until === null || !shown) return
  const timer = setTimeout(refresh, Math.max(0, Date.parse(until) - Date.now()))
  onCleanup(() => clearTimeout(timer))
}, { immediate: true })

onActivated(() => { visible.value = true })
onDeactivated(() => { visible.value = false })

function selectFormat(event: Event): void {
  const value = (event.target as HTMLSelectElement).value
  if (value === 'gpkg' || value === 'shp') format.value = value
}

async function act(): Promise<void> {
  if (!canAct.value) return
  const requested = query.value
  const current = item.value
  busy.value = current?.status === 'ready' ? 'downloading' : 'submitting'
  actionError.value = null
  try {
    if (current?.status === 'ready') {
      await exports.download(current.id)
    } else {
      const accepted = await exports.submit(requested)
      if (accepted.status === 'ready' && exports.item(requested)?.id === accepted.id) {
        busy.value = 'downloading'
        await exports.download(accepted.id)
      }
    }
  } catch (cause) {
    const fallback = busy.value === 'downloading'
      ? '暂时无法打开下载，请稍后再试。'
      : '暂时无法确认是否受理，请先核对导出状态。'
    const failure = getRequestError(cause, fallback)
    if (failure.kind !== 'cancelled') {
      actionError.value = {
        query: requested,
        message: busy.value === 'downloading' && failure.kind === 'timeout' ? '下载授权超时，请重试下载。' : failure.message,
      }
      if (requested === query.value) refresh()
    }
  } finally {
    busy.value = null
  }
}
</script>

<template>
  <div class="vector-export">
    <select
      v-if="fixedFormat === null && snapshot?.sourceUnavailable !== true"
      :value="format"
      :disabled="busy !== null"
      aria-label="矢量格式"
      @change="selectFormat"
    >
      <option
        v-for="(label, value) in vectorFormatLabels"
        :key="value"
        :value="value"
      >
        {{ label }}
      </option>
    </select>
    <span
      v-if="snapshot === null"
      role="status"
    >正在查询矢量状态…</span>
    <template v-else-if="snapshot.error !== null">
      <button
        v-if="!snapshot.sourceUnavailable"
        type="button"
        :disabled="refreshing || busy !== null"
        @click="refresh()"
      >
        重新查询
      </button>
      <span
        class="export-error"
        role="alert"
      >{{ snapshot.error }}</span>
    </template>
    <template v-else>
      <button
        v-if="!pending"
        type="button"
        :disabled="!canAct"
        @click="act"
      >
        {{ buttonText }}
      </button>
      <span
        v-if="submissionUnavailableReason !== null && status !== 'ready' && !pending"
        class="export-status"
        role="status"
      >{{ submissionUnavailableReason }}</span>
      <span
        v-else-if="item === undefined"
        class="export-status"
      >成品保留 24 小时</span>
      <span
        v-else-if="item.status === 'ready'"
        class="export-status"
        role="status"
      >
        <template v-if="item.size_bytes !== null">
          {{ vectorFileSize(item.size_bytes) }}<template v-if="item.expires_at !== null"> · </template>
        </template>
        <template v-if="item.expires_at !== null">
          <time :datetime="item.expires_at">{{ new Date(item.expires_at).toLocaleString('zh-CN') }}</time> 到期
        </template>
      </span>
      <span
        v-else
        class="export-status"
        role="status"
      >
        <template v-if="pending">
          {{ item.reason ?? (item.status === 'queued' ? '排队中，' : '正在后台生成，') }}您可以继续使用系统的其他功能。生成完成后将尝试自动下载，若刷新或关闭系统，可前往消息与任务中心手动下载。
        </template>
        <template v-else>
          {{ item.reason ?? vectorStatusLabels[item.status] }}
        </template>
      </span>
    </template>
    <span
      v-if="snapshot?.error === null && actionError?.query === query && actionError.message !== item?.reason"
      class="export-error"
      role="alert"
    >{{ actionError.message }}</span>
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

.export-status {
  color: #536982;
  font-size: 13px;
}

.export-error {
  padding: 4px 8px;
  border-radius: 4px;
  background: #fef3f2;
  color: #b42318;
  font-size: 13px;
}
</style>
