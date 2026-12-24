<script setup lang="ts">
import { computed } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import {
  confirmChangeHistoryDeletion,
  getChangeHistory,
  listChangeHistory,
  previewChangeHistoryDeletion,
} from '@/api/change/classification'
import { isBinaryChangeTaskId } from '@/utils/change/binaryTaskId'
import type { ChangeHistoryDeletionId, ChangeHistoryDetail, ChangeHistoryMode } from '@/types/change/classification'
import { getApiErrorMessage } from '@/utils/http/apiError'
import type { HistoryListRow } from '@/components/history/HistoryListPanel.vue'
import ResultHistoryPage from '@/components/history/ResultHistoryPage.vue'
import { usePreferencesStore } from '@/stores/preferences'
import { useResultHistoryPage } from '@/composables/history/useResultHistoryPage'
import BinaryChangeResultDetail from '@/components/change/BinaryChangeResultDetail.vue'
import ClassificationChangeHistoryDetail from './components/ClassificationChangeHistoryDetail.vue'

defineOptions({ name: 'ChangeHistoryView' })

type ModeFilter = 'all' | ChangeHistoryMode
type HistoryDetail =
  | { mode: 'classification'; result: ChangeHistoryDetail }
  | { mode: 'binary'; taskId: string }

const modeLabels: Record<ModeFilter, string> = {
  all: '全部模式',
  classification: '地物分类对比',
  binary: '二值变化检测',
}
const binaryIdPrefix = 'binary:'
const route = useRoute()
const router = useRouter()
const preferences = usePreferencesStore()
const mode = computed<ModeFilter>({
  get() {
    const query = route.query.mode
    const value = Array.isArray(query) ? query[0] : query
    return value === 'classification' || value === 'binary' ? value : 'all'
  },
  set(value) {
    void router.push({ name: 'ChangeHistory', query: value === 'all' ? {} : { mode: value } })
  },
})

function parseResultId(value: string | null): string | null {
  if (value === null) return null
  if (value.startsWith(binaryIdPrefix)) {
    return isBinaryChangeTaskId(value.slice(binaryIdPrefix.length)) ? value : null
  }
  if (!/^\d+$/.test(value)) return null
  const parsed = Number(value)
  return Number.isSafeInteger(parsed) && parsed > 0 ? String(parsed) : null
}

async function loadDetail(id: string): Promise<HistoryDetail> {
  if (id.startsWith(binaryIdPrefix)) return { mode: 'binary', taskId: id.slice(binaryIdPrefix.length) }
  return { mode: 'classification', result: await getChangeHistory(Number(id)) }
}

const detailErrorFallback = '暂时无法读取这条变化记录的详情，请稍后重新打开。'
const {
  session,
  view: sessionView,
  openResult,
  changePage,
  backToList,
  refreshAfterDeletion,
} = useResultHistoryPage({
  routeName: 'ChangeHistory',
  filterQueryKey: 'mode',
  api: {
    list: (page, pageSize) => listChangeHistory(page, pageSize, mode.value === 'all' ? null : mode.value),
    get: loadDetail,
  },
  parseResultId,
  formatError: (error, reading) => getApiErrorMessage(error, reading === 'detail'
    ? detailErrorFallback : '暂时无法读取变化历史，请稍后刷新页面。'),
})

const isBinaryView = computed(() => {
  const detail = sessionView.value.detail
  return detail === null ? mode.value === 'binary' : detail.mode === 'binary'
})

const listRows = computed<HistoryListRow<ChangeHistoryDeletionId>[]>(() => sessionView.value.items.map(item => {
  const { before, after, model } = item.source
  const binary = item.mode === 'binary'
  const modelUnavailable = !binary && !item.model_available
  const deleteId: ChangeHistoryDeletionId = binary
    ? `${binaryIdPrefix}${item.result_id}`
    : item.result_id
  const statusLabel = binary ? '已完成' : (item.result_status === 'AVAILABLE' ? '可查看' : '结果数据不完整')
  return {
    id: String(deleteId),
    deleteId,
    title: `${before.name ?? '未记录影像名称'} → ${after.name ?? '未记录影像名称'}`,
    subtitle: `${modeLabels[item.mode]} · ${model.name ?? '未记录模型名称'}${modelUnavailable ? ' · 原模型不可用' : ''}`,
    completedAt: item.completed_at,
    statusLabel,
    statusType: binary || item.result_status === 'AVAILABLE' ? 'success' : 'warning',
  }
}))
</script>

<template>
  <ResultHistoryPage
    eyebrow="CHANGE HISTORY"
    title="变化检测历史"
    subtitle="查看当前账号已保存的地物分类对比和二值变化检测结果。"
    :back-label="isBinaryView ? '返回二值变化检测' : '返回地物分类对比'"
    :rows="listRows"
    :filter-key="mode"
    :preview-deletion="previewChangeHistoryDeletion"
    :confirm-deletion="confirmChangeHistoryDeletion"
    :total="sessionView.total"
    :page="sessionView.page"
    :page-size="sessionView.pageSize"
    :selected-id="sessionView.selectedId"
    :list-status="sessionView.listStatus"
    :list-error="sessionView.listError"
    :detail-status="sessionView.detailStatus"
    :detail-error="sessionView.detailError"
    :detail-error-fallback="detailErrorFallback"
    empty-description="请从左侧选择一条变化结果"
    @back="router.push({ name: isBinaryView ? 'BinaryChange' : 'Change' })"
    @open="openResult"
    @page-change="changePage"
    @retry-list="session.loadList()"
    @refresh-detail="session.refreshDetail"
    @deletion-completed="refreshAfterDeletion"
  >
    <template #header-actions>
      <label class="mode-filter">
        <span>检测模式</span>
        <el-select
          v-model="mode"
          aria-label="检测模式"
        >
          <el-option
            v-for="(label, value) in modeLabels"
            :key="value"
            :label="label"
            :value="value"
          />
        </el-select>
      </label>
    </template>

    <ClassificationChangeHistoryDetail
      v-if="sessionView.detail !== null && sessionView.detail.mode === 'classification'"
      :key="sessionView.detail.result.result_id"
      :result="sessionView.detail.result"
      :unit="preferences.areaUnit"
      @close="backToList"
      @refresh="session.refreshDetail"
    />
    <div
      v-else-if="sessionView.detail !== null"
      class="binary-detail"
    >
      <div class="binary-detail-actions">
        <el-button @click="backToList">
          返回列表
        </el-button>
        <el-button @click="session.refreshDetail">
          刷新
        </el-button>
      </div>
      <BinaryChangeResultDetail
        :key="sessionView.detail.taskId"
        :task-id="sessionView.detail.taskId"
      >
        <template #unavailable-actions>
          <el-button
            type="primary"
            plain
            @click="router.push({ name: 'BinaryChange' })"
          >
            重新分析
          </el-button>
        </template>
      </BinaryChangeResultDetail>
    </div>
  </ResultHistoryPage>
</template>

<style scoped>
.mode-filter {
  display: grid;
  gap: 5px;
  color: #475467;
  font-size: 12px;
  font-weight: 700;
}

.mode-filter .el-select {
  width: 150px;
}

.binary-detail {
  display: grid;
  gap: 14px;
}

.binary-detail-actions {
  justify-self: end;
}
</style>
