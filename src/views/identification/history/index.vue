<script setup lang="ts">
import { computed } from 'vue'
import { useRouter } from 'vue-router'
import {
  confirmIdentificationHistoryDeletion,
  getIdentificationHistory,
  listIdentificationHistory,
  previewIdentificationHistoryDeletion,
} from '@/api/identification/results'
import type { IdentificationHistoryItem } from '@/types/identification/results'
import { getApiErrorMessage } from '@/utils/http/apiError'
import type { HistoryListRow } from '@/components/history/HistoryListPanel.vue'
import ResultHistoryPage from '@/components/history/ResultHistoryPage.vue'
import { useResultHistoryPage } from '@/composables/history/useResultHistoryPage'
import { usePreferencesStore } from '@/stores/preferences'
import IdentificationHistoryDetail from './components/IdentificationHistoryDetail.vue'

defineOptions({
  name: 'IdentificationHistoryView',
})

const router = useRouter()
const preferences = usePreferencesStore()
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

function sourceName(item: IdentificationHistoryItem, field: 'image' | 'model'): string {
  const source = item.source
  if (source === null || source[field].name === null) return '未记录名称'
  return source[field].name
}

const listRows = computed<HistoryListRow<string>[]>(() => sessionView.value.items.map(item => ({
  id: item.result_id,
  deleteId: item.result_id,
  title: sourceName(item, 'image'),
  subtitle: `模型：${sourceName(item, 'model')}${item.model_available ? '' : ' · 原模型不可用'}`,
  completedAt: item.completed_at,
  statusLabel: item.area_status === 'SUCCEEDED' ? '面积统计已保存' : '识别结果已保存，面积统计未保存',
  statusType: item.area_status === 'SUCCEEDED' ? 'success' : 'info',
})))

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
    @refresh-detail="session.refreshDetail"
    @deletion-completed="refreshAfterDeletion"
  >
    <IdentificationHistoryDetail
      v-if="sessionView.detail !== null"
      :detail="sessionView.detail"
      :unit="preferences.areaUnit"
      @back="backToList"
      @refresh="session.refreshDetail"
    />
  </ResultHistoryPage>
</template>
