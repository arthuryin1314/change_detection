<script setup lang="ts">
import { computed, onActivated, onDeactivated, shallowRef, watch } from 'vue'
import ChangeZipProgress from '@/components/change/ChangeZipProgress.vue'
import { useTaskPolling } from '@/composables/task/useTaskPolling'
import { useChangeZipsStore } from '@/stores/changeZips'
import { useUsersStore } from '@/stores/users'
import { changeZipStatusLabels } from '@/utils/change/changeZip'
import { getRequestError } from '@/utils/http/apiError'

const { resultId, submissionUnavailableReason = null } = defineProps<{
  resultId: string | number
  submissionUnavailableReason?: string | null
}>()
const zips = useChangeZipsStore()
const users = useUsersStore()
const shown = shallowRef(true)
const queryError = shallowRef<string | null>(null)
const actionError = shallowRef<{ message: string; previousExportId: number | null | undefined } | null>(null)
const denied = shallowRef(false)
const checked = shallowRef(false)
const id = computed(() => String(resultId))
const item = computed(() => zips.items.get(id.value))
const status = computed(() => item.value?.status)
const pending = computed(() => status.value === 'queued' || status.value === 'running')
const showProgress = computed(() => pending.value && !denied.value && (checked.value || queryError.value !== null))
const submitting = computed(() => zips.submitting.has(id.value))
const downloading = computed(() => item.value != null && zips.downloading.has(item.value.id))
const query = computed(() => ({ id: id.value, shown: shown.value, session: users.sessionVersion }))

watch(query, () => {
  checked.value = false
  denied.value = false
  actionError.value = null
  queryError.value = null
}, { flush: 'sync' })

const polling = useTaskPolling(query, async (requested, signal) => {
  if (!requested.shown) return true
  try {
    await zips.lookup(requested.id, signal)
    if (!signal.aborted && requested === query.value) {
      checked.value = true
      denied.value = false
      queryError.value = null
    }
    return true
  } catch (cause) {
    if (signal.aborted || requested !== query.value) return true
    const failure = getRequestError(cause, '暂时无法查询 ZIP 打包状态，请稍后重试。')
    denied.value = failure.status === 403 || failure.status === 404
    queryError.value = denied.value ? '来源结果已不可查看。' : failure.message
    return false
  }
}, () => shown.value && pending.value && !denied.value)

const expiresAt = computed(() => status.value === 'ready' ? item.value?.expires_at ?? null : null)
watch([expiresAt, shown], ([until, visible], _, onCleanup) => {
  if (until === null || !visible) return
  const timer = setTimeout(() => void polling.refresh(), Math.max(0, Date.parse(until) - Date.now()))
  onCleanup(() => clearTimeout(timer))
}, { immediate: true })

onActivated(() => { shown.value = true })
onDeactivated(() => { shown.value = false })

const actionLabel = computed(() => {
  if (submitting.value) return '正在提交…'
  if (downloading.value) return '正在打开下载…'
  if (status.value === 'ready') return '下载 ZIP'
  if (status.value === 'failed') return '重试打包'
  if (status.value === 'expired' || status.value === 'unavailable') return '重新打包'
  return '打包 ZIP'
})

const statusText = computed(() => {
  const current = item.value
  if (current == null || current.status === 'ready') return null
  return current.reason ?? (pending.value ? null : changeZipStatusLabels[current.status])
})

const actionErrorMessage = computed(() => {
  const error = actionError.value
  const latest = item.value
  if (error === null || error.message === statusText.value) return null
  if (error.previousExportId !== undefined && latest != null && latest.id !== error.previousExportId) return null
  return error.message
})

async function act(): Promise<void> {
  if (!checked.value || queryError.value !== null || pending.value || submitting.value || downloading.value) return
  const current = item.value
  if (current?.status !== 'ready' && submissionUnavailableReason !== null) return
  const requested = query.value
  actionError.value = null
  try {
    if (current?.status === 'ready') await zips.download(current.id)
    else await zips.submit(requested.id)
  } catch (cause) {
    if (requested !== query.value) return
    const fallback = current?.status === 'ready'
      ? '暂时无法打开 ZIP 下载，请稍后重试。'
      : '暂时无法确认打包是否受理，请先核对 ZIP 状态。'
    const failure = getRequestError(cause, fallback)
    if (failure.kind !== 'cancelled') {
      actionError.value = { message: failure.message, previousExportId: current?.status === 'ready' ? undefined : current?.id ?? null }
    }
    await polling.refresh()
  }
}
</script>

<template>
  <div
    class="change-zip"
    aria-label="分类对比 ZIP"
  >
    <template v-if="showProgress && item != null">
      <span v-if="queryError !== null">上次查到的进度</span>
      <ChangeZipProgress :item="item" />
      <span>可离开此页，在任务中心查看进度。</span>
    </template>
    <template v-if="queryError !== null">
      <span
        class="zip-error"
        role="alert"
      >{{ queryError }}</span>
      <button
        v-if="!denied"
        type="button"
        :disabled="polling.manualQuerying.value"
        @click="polling.refresh()"
      >
        {{ showProgress ? '立即查询' : '重新查询' }}
      </button>
    </template>
    <span
      v-else-if="!checked"
      role="status"
    >正在查询 ZIP 状态…</span>
    <template v-else>
      <button
        v-if="!pending && (status === 'ready' || submissionUnavailableReason === null)"
        type="button"
        :disabled="submitting || downloading || polling.manualQuerying.value"
        @click="act"
      >
        {{ actionLabel }}
      </button>
      <span
        v-if="statusText"
        role="status"
      >{{ statusText }}</span>
      <span
        v-if="expiresAt !== null"
        role="status"
      >
        <time :datetime="expiresAt">{{ new Date(expiresAt).toLocaleString('zh-CN') }}</time> 到期
      </span>
      <span v-else-if="!pending && submissionUnavailableReason !== null">{{ submissionUnavailableReason }}</span>
      <span v-else-if="item === null">成品保留 24 小时</span>
    </template>
    <span
      v-if="actionErrorMessage !== null && queryError === null"
      class="zip-error"
      role="alert"
    >{{ actionErrorMessage }}</span>
  </div>
</template>

<style scoped>
.change-zip {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  color: #465d76;
  font-size: 13px;
}

.change-zip button {
  min-height: 32px;
  padding: 0 10px;
  border: 1px solid #c4d6ea;
  border-radius: 4px;
  background: #fff;
  color: #204d78;
  font: inherit;
  cursor: pointer;
}

.change-zip button:disabled {
  color: #667085;
  cursor: not-allowed;
}

.zip-error {
  color: #b42318;
}
</style>
