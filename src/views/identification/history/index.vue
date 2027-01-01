<script setup lang="ts">
import { computed, onBeforeUnmount, shallowRef, watch } from 'vue'
import { ElMessage } from 'element-plus'
import { useRoute, useRouter } from 'vue-router'
import {
  confirmIdentificationHistoryDeletion,
  getIdentificationHistory,
  getIdentificationRequest,
  listIdentificationHistory,
  previewIdentificationHistoryDeletion,
} from '@/api/identification/results'
import type { IdentificationHistoryItem } from '@/types/identification/results'
import { getApiErrorMessage } from '@/utils/http/apiError'
import type { HistoryListRow } from '@/components/history/HistoryListPanel.vue'
import HistoryDeletionImpacts from '@/components/history/HistoryDeletionImpacts.vue'
import ResultHistoryPage from '@/components/history/ResultHistoryPage.vue'
import { useResultHistoryPage } from '@/composables/history/useResultHistoryPage'
import { usePreferencesStore } from '@/stores/preferences'
import { useUsersStore } from '@/stores/users'
import { resultModelVersionLabels } from '@/utils/model/resultModel'
import IdentificationHistoryDetail from './components/IdentificationHistoryDetail.vue'
import { useIdentificationRepair } from './identificationRepair'

defineOptions({
  name: 'IdentificationHistoryView',
})

const router = useRouter()
const route = useRoute()
const preferences = usePreferencesStore()
const users = useUsersStore()
const detailErrorFallback = '暂时无法读取这条识别记录的详情，请稍后重新打开。'

const {
  session,
  view: sessionView,
  openResult,
  changePage,
  backToList,
  refreshAfterDeletion,
} = useResultHistoryPage({
  routeName: 'IdentificationHistory',
  api: { list: listIdentificationHistory, get: getIdentificationHistory },
  parseResultId: value => value === null || value.length === 0 ? null : value,
  formatError: (error, reading) => getApiErrorMessage(error, reading === 'detail'
    ? detailErrorFallback : '暂时无法读取识别历史，请稍后刷新页面。'),
})

const repair = useIdentificationRepair(computed(() => ({
  id: sessionView.value.selectedId,
  sessionVersion: users.sessionVersion,
  detail: sessionView.value.detail,
})))
const refreshInFlight = shallowRef<symbol | null>(null)
const originalLookup = shallowRef<AbortController | null>(null)
const repairView = computed(() => {
  const state = repair.view.value
  const refreshing = refreshInFlight.value !== null
  return { ...state, busy: state.busy || refreshing, disabled: state.disabled || refreshing }
})

function resetRefresh(): void {
  refreshInFlight.value = null
}

function cancelOriginalLookup(): void {
  originalLookup.value?.abort()
  originalLookup.value = null
}

watch([() => sessionView.value.selectedId, () => users.sessionVersion], resetRefresh, { flush: 'sync' })
watch([
  () => sessionView.value.selectedId, () => users.sessionVersion,
  () => route.query.sourceRequest, () => route.query.sourceResult,
], cancelOriginalLookup, { flush: 'sync' })
onBeforeUnmount(resetRefresh)
onBeforeUnmount(cancelOriginalLookup)

async function refreshDetail(): Promise<void> {
  if (repairView.value.busy) return
  const pending = Symbol()
  refreshInFlight.value = pending
  try {
    // 两条记录可能共用同一套文件，按顺序核对避免争用文件锁。
    await repair.verify()
    if (refreshInFlight.value === pending) await session.refreshDetail()
  } finally {
    if (refreshInFlight.value === pending) resetRefresh()
  }
}

function submitRepair(): void {
  if (!repairView.value.disabled) void repair.submit()
}

async function openOriginal(resultId: string, taskId: number | null) {
  if (originalLookup.value !== null) return
  const { sourceRequest, sourceResult } = route.query
  if (typeof sourceRequest !== 'string' || sourceResult !== resultId) {
    await router.push({ name: 'Identification', query: taskId === null ? { resultId } : { task: taskId } })
    return
  }
  const pending = new AbortController()
  originalLookup.value = pending
  const fallback = '暂时无法核对来源任务，请在消息与任务中心重新打开。'
  try {
    const origin = await getIdentificationRequest(sourceRequest, pending.signal)
    if (pending.signal.aborted) return
    if (origin.result_id !== resultId || origin.task_id == null) {
      ElMessage.warning(fallback)
      return
    }
    await router.push({ name: 'Identification', query: { task: origin.task_id } })
  } catch (error) {
    if (!pending.signal.aborted) ElMessage.warning(getApiErrorMessage(error, fallback))
  } finally {
    if (originalLookup.value === pending) originalLookup.value = null
  }
}

function sourceName(item: IdentificationHistoryItem, field: 'image' | 'model'): string {
  const source = item.source
  if (source === null || source[field].name === null) return '未记录名称'
  return source[field].name
}

const listRows = computed<HistoryListRow<string>[]>(() => sessionView.value.items.map(item => {
  const hasSavedArea = item.area_status === 'SUCCEEDED'
  const areaStatus = hasSavedArea ? '面积统计已保存' : '识别结果已保存，面积统计未保存'
  return {
    id: item.result_id,
    deleteId: item.result_id,
    title: sourceName(item, 'image'),
    subtitle: [
      item.source === null ? '影像编号待核实' : `影像编号：${item.source.image.id}`,
      `拍摄日期：${item.source?.image.capture_date ?? '未记录'}`,
      `模型：${sourceName(item, 'model')}`,
      ...(item.model == null ? item.model_available ? [] : ['原模型不可用'] : [resultModelVersionLabels[item.model.status]]),
    ].join(' · '),
    completedAt: item.completed_at,
    statusLabel: areaStatus,
    statusType: hasSavedArea ? 'success' : 'info',
  }
}))

</script>

<template>
  <ResultHistoryPage
    eyebrow="CLASSIFICATION HISTORY"
    title="地物识别历史"
    subtitle="查看过去识别成功的分类结果，以及当时使用的影像和模型。"
    back-label="返回地物识别"
    :rows="listRows"
    :preview-deletion="previewIdentificationHistoryDeletion"
    :confirm-deletion="confirmIdentificationHistoryDeletion"
    :total="sessionView.total"
    :page="sessionView.page"
    :page-size="sessionView.pageSize"
    :selected-id="sessionView.selectedId"
    :list-status="sessionView.listStatus"
    :list-error="sessionView.listError"
    :detail-status="sessionView.detailStatus"
    :detail-error="sessionView.detailError"
    :detail-error-fallback="detailErrorFallback"
    empty-description="请从左侧选择一条识别结果"
    @back="router.push({ name: 'Identification' })"
    @open="openResult"
    @page-change="changePage"
    @retry-list="session.loadList()"
    @refresh-detail="refreshDetail"
    @deletion-completed="refreshAfterDeletion"
  >
    <template #deletion-impact="{ preview }">
      <HistoryDeletionImpacts
        :preview="preview"
        :rows="listRows"
      />
    </template>

    <IdentificationHistoryDetail
      v-if="sessionView.detail !== null"
      :detail="sessionView.detail"
      :unit="preferences.areaUnit"
      :repair="repairView"
      :opening-original="originalLookup !== null"
      @back="backToList"
      @open-original="openOriginal"
      @refresh="refreshDetail"
      @repair="submitRepair"
    />
  </ResultHistoryPage>
</template>
