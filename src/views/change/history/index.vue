<script setup lang="ts">
import { computed, onMounted, onScopeDispose } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import {
  confirmChangeHistoryDeletion,
  getChangeHistory,
  listChangeHistory,
  previewChangeHistoryDeletion,
} from '@/api/change/classification'
import { isBinaryChangeTaskId } from '@/utils/change/binaryTaskId'
import { changeMappingInProgress, changeMappingLabels } from '@/utils/change/classificationProgress'
import type { ChangeHistoryDeletionId, ChangeHistoryDetail, ChangeHistoryMode } from '@/types/change/classification'
import { resultModelVersionLabels } from '@/utils/model/resultModel'
import { getApiErrorMessage, getRequestError } from '@/utils/http/apiError'
import type { HistoryListRow } from '@/components/history/HistoryListPanel.vue'
import ResultHistoryPage from '@/components/history/ResultHistoryPage.vue'
import { usePreferencesStore } from '@/stores/preferences'
import { useResultHistoryPage } from '@/composables/history/useResultHistoryPage'
import { useTaskPolling } from '@/composables/task/useTaskPolling'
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

function refreshClassificationDetail(): Promise<void> {
  return session.refreshDetail(error => {
    const failure = getRequestError(error)
    return failure.kind === 'network' || failure.kind === 'timeout'
      || (failure.status !== undefined && failure.status >= 500)
  })
}

const classificationDetail = computed(() => {
  const detail = sessionView.value.detail
  return detail?.mode === 'classification' ? detail.result : null
})
const { refresh: refreshMapping, manualQuerying: refreshingMapping } = useTaskPolling(
  () => sessionView.value.selectedId,
  async () => {
    if (classificationDetail.value === null) return true
    await refreshClassificationDetail()
    return sessionView.value.detailError === null
  },
  () => {
    const detail = classificationDetail.value
    return detail !== null && (changeMappingInProgress(detail.mapping_status)
      || detail.mapping_can_regenerate === true)
  },
  () => changeMappingInProgress(classificationDetail.value?.mapping_status) ? 1500 : 7500,
)
onMounted(() => globalThis.window?.addEventListener('focus', refreshMapping))
onScopeDispose(() => globalThis.window?.removeEventListener('focus', refreshMapping))

const listRows = computed<HistoryListRow<ChangeHistoryDeletionId>[]>(() => sessionView.value.items.map(item => {
  const { before, after, model } = item.source
  const binary = item.mode === 'binary'
  const version = binary ? null : item.model
  const modelLabel = binary ? model.name : version?.name ?? model.name
  const modelStatus = binary ? null : version == null
    ? (item.model_available ? null : '原模型不可用')
    : resultModelVersionLabels[version.status]
  const deleteId: ChangeHistoryDeletionId = binary
    ? `${binaryIdPrefix}${item.result_id}`
    : item.result_id
  const detail = sessionView.value.detail
  const mappingStatus = binary ? undefined
    : detail?.mode === 'classification' && detail.result.result_id === item.result_id
      ? detail.result.mapping_status : item.mapping_status
  const mappingLabel = mappingStatus === 'FAILED' || mappingStatus === 'STOPPED' ? '部分完成'
    : mappingStatus == null ? '可查看' : changeMappingLabels[mappingStatus]
  const statusLabel = binary ? '已完成' : item.result_status === 'AVAILABLE' ? mappingLabel : '结果数据不完整'
  return {
    id: String(deleteId),
    deleteId,
    title: `${before.name ?? '未记录影像名称'} → ${after.name ?? '未记录影像名称'}`,
    subtitle: [modeLabels[item.mode], modelLabel ?? '未记录模型名称', version?.version, modelStatus].filter(Boolean).join(' · '),
    completedAt: item.completed_at,
    statusLabel,
    statusType: binary || (item.result_status === 'AVAILABLE' && (mappingStatus == null
      || mappingStatus === 'SUCCEEDED' || mappingStatus === 'LEGACY_NO_MAP')) ? 'success' : 'warning',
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

    <template #deletion-impact="{ preview }">
      <p v-if="preview.binary_repairs_to_stop !== undefined && preview.binary_repairs_to_stop > 0">
        确认删除后将停止 {{ preview.binary_repairs_to_stop }} 项二值成果修复。
      </p>
      <p v-if="preview.binary_rasters_to_delete !== undefined && preview.binary_rasters_to_delete > 0">
        将同时删除 {{ preview.binary_rasters_to_delete }} 个二值成果栅格文件。
      </p>
      <p v-if="preview.pdf_reports_to_stop !== undefined && preview.pdf_reports_to_stop > 0">
        将停止 {{ preview.pdf_reports_to_stop }} 项 PDF 导出。
      </p>
      <p v-if="preview.pdf_reports_to_delete !== undefined && preview.pdf_reports_to_delete > 0">
        将同时删除 {{ preview.pdf_reports_to_delete }} 份已导出的 PDF 报告。
      </p>
      <p v-if="preview.change_zips_to_stop !== undefined && preview.change_zips_to_stop > 0">
        将停止 {{ preview.change_zips_to_stop }} 项 ZIP 打包。
      </p>
      <p v-if="preview.change_zips_to_delete !== undefined && preview.change_zips_to_delete > 0">
        将同时删除 {{ preview.change_zips_to_delete }} 份 ZIP 成品。
      </p>
    </template>

    <ClassificationChangeHistoryDetail
      v-if="sessionView.detail !== null && sessionView.detail.mode === 'classification'"
      :key="sessionView.detail.result.result_id"
      :result="sessionView.detail.result"
      :unit="preferences.areaUnit"
      :refreshing="refreshingMapping"
      :refresh-error="sessionView.detailError"
      @close="backToList"
      @refresh="refreshMapping"
    />
    <div
      v-else-if="sessionView.detail !== null"
      class="binary-detail"
    >
      <div class="binary-detail-actions">
        <el-button @click="backToList">
          返回列表
        </el-button>
      </div>
      <BinaryChangeResultDetail
        :key="sessionView.detail.taskId"
        :task-id="sessionView.detail.taskId"
      />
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
