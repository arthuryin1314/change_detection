<script setup lang="ts">
import { computed, ref } from 'vue'
import { useRouter } from 'vue-router'
import { getChangeHistory, listChangeHistory } from '@/api/changeResults'
import { getImageDetails } from '@/api/images'
import type { ChangeResultSnapshot } from '@/types/changeResult'
import { getApiErrorMessage } from '@/utils/apiError'
import ChangeMatrixSummary from '@/views/history/components/ChangeMatrixSummary.vue'
import type { HistoryListRow } from '@/views/history/components/HistoryListPanel.vue'
import ResultHistoryPage from '@/views/history/components/ResultHistoryPage.vue'
import ResultSourceSummary from '@/views/history/components/ResultSourceSummary.vue'
import ImagePreviewDialog from '@/views/database/components/ImagePreviewDialog.vue'
import { createHistoryImagePreview } from '@/views/history/historyImagePreview'
import { useResultHistoryPage } from '@/views/history/useResultHistoryPage'
import ChangeReportPreview from './ChangeReportPreview.vue'
import ChangeResultVisualization from '@/views/change/components/ChangeResultVisualization.vue'

defineOptions({
  name: 'ChangeHistoryView',
})

const router = useRouter()
const reportPreview = ref<InstanceType<typeof ChangeReportPreview> | null>(null)

const {
  session,
  view: sessionView,
  selectedUnit,
  openResult,
  changePage,
  backToList,
} = useResultHistoryPage({
  routeName: 'ChangeHistory',
  api: { list: listChangeHistory, get: getChangeHistory },
  parseResultId: value => {
    const parsed = Number(value)
    return Number.isInteger(parsed) && parsed > 0 ? parsed : null
  },
  formatError: error => getApiErrorMessage(error, '读取变化历史失败'),
})
const imagePreview = createHistoryImagePreview(
  getImageDetails,
  error => getApiErrorMessage(error, '源影像不存在或无权访问'),
)
const imagePreviewView = imagePreview.view

function sourceName(snapshot: ChangeResultSnapshot, field: 'image' | 'model'): string {
  const source = snapshot.source
  if (source === undefined || source === null || source[field].name === null) {
    return '历史名称未记录'
  }
  return source[field].name
}

const listRows = computed<HistoryListRow[]>(() => sessionView.value.items.map(item => ({
  id: item.result_id,
  title: `${sourceName(item.before, 'image')} → ${sourceName(item.after, 'image')}`,
  subtitle: `模型：${sourceName(item.before, 'model')} · 结果 #${item.result_id}${item.model_available ? '' : ' · 原模型不可用'}`,
  completedAt: item.completed_at,
  statusLabel: item.result_status === 'AVAILABLE' ? '可查看' : '结果数据不完整',
  statusType: item.result_status === 'AVAILABLE' ? 'success' : 'warning',
})))

function formatDate(value: string | null): string {
  if (value === null) return '未记录'
  return new Intl.DateTimeFormat('zh-CN', {
    dateStyle: 'medium',
    timeStyle: 'medium',
    hour12: false,
  }).format(new Date(value))
}

function openReport(): void {
  if (sessionView.value.detail !== null && reportPreview.value !== null) reportPreview.value.open()
}

function setImagePreviewVisible(value: boolean): void {
  if (!value) imagePreview.close()
}

</script>

<template>
  <ResultHistoryPage
    eyebrow="CHANGE HISTORY"
    title="变化检测历史"
    subtitle="查看当前账号已保存的变化矩阵及其计算上下文。"
    back-label="返回变化检测"
    :rows="listRows"
    :total="sessionView.total"
    :page="sessionView.page"
    :page-size="sessionView.pageSize"
    :selected-id="sessionView.selectedId"
    :list-status="sessionView.listStatus"
    :list-error="sessionView.listError"
    :detail-status="sessionView.detailStatus"
    :detail-error="sessionView.detailError"
    detail-error-fallback="读取变化历史详情失败"
    empty-description="请从左侧选择一条变化结果"
    :unit="selectedUnit"
    @update:unit="session.setUnit"
    @back="router.push({ name: 'Change' })"
    @open="openResult"
    @page-change="changePage"
    @retry-list="session.loadList()"
    @refresh-detail="session.refreshDetail"
  >
    <article
      v-if="sessionView.detail !== null"
      class="change-detail"
    >
      <header class="detail-heading">
        <div>
          <p class="detail-kicker">
            TRANSITION RESULT #{{ sessionView.detail.result_id }}
          </p>
          <h2>
            {{ sourceName(sessionView.detail.before, 'image') }}
            <span>→</span>
            {{ sourceName(sessionView.detail.after, 'image') }}
          </h2>
          <p>
            计算于 {{ formatDate(sessionView.detail.calculated_at) }}
          </p>
        </div>
        <div class="detail-actions">
          <el-button @click="backToList">
            返回列表
          </el-button>
          <el-button
            type="primary"
            plain
            @click="openReport"
          >
            预览 PDF 报告
          </el-button>
          <el-button @click="session.refreshDetail">
            刷新
          </el-button>
        </div>
      </header>

      <p v-if="!sessionView.detail.model_available">
        原模型不可用，不能重新执行；已保存的变化矩阵和报告仍可查看。
      </p>

      <div class="period-sources">
        <ResultSourceSummary
          title="变化前"
          :source="sessionView.detail.before.source"
          :image-id="sessionView.detail.before.source_image_id"
          :image-version="sessionView.detail.before.image_content_sha256"
          :model-version="sessionView.detail.before.weight_content_sha256"
          :pipeline-version="sessionView.detail.before.pipeline_version"
          :scheme-version="sessionView.detail.before.classification_scheme_version"
          @open-image="imagePreview.open"
        />
        <ResultSourceSummary
          title="变化后"
          :source="sessionView.detail.after.source"
          :image-id="sessionView.detail.after.source_image_id"
          :image-version="sessionView.detail.after.image_content_sha256"
          :model-version="sessionView.detail.after.weight_content_sha256"
          :pipeline-version="sessionView.detail.after.pipeline_version"
          :scheme-version="sessionView.detail.after.classification_scheme_version"
          @open-image="imagePreview.open"
        />
      </div>

      <section class="matrix-card">
        <div class="matrix-title">
          <h3>地物变化转移矩阵</h3>
          <p>行表示变化前，列表示变化后；统计范围为两期共同有效区域。</p>
        </div>
        <ChangeMatrixSummary
          :result="sessionView.detail"
          :unit="sessionView.unit"
        />
        <ChangeResultVisualization
          :result="sessionView.detail"
          :unit="sessionView.unit"
          scene="identificationHistory"
        />
      </section>
    </article>
  </ResultHistoryPage>

  <ChangeReportPreview
    v-if="sessionView.detail !== null"
    ref="reportPreview"
    :result-id="sessionView.detail.result_id"
    :unit="sessionView.unit"
  />

  <ImagePreviewDialog
    :model-value="imagePreviewView.visible"
    :image="imagePreviewView.image"
    title="历史结果源影像"
    :loading="imagePreviewView.status === 'loading'"
    :error="imagePreviewView.error"
    @update:model-value="setImagePreviewVisible"
  />
</template>

<style scoped>
.change-detail {
  display: grid;
  min-width: 0;
  gap: 16px;
}

.detail-heading {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 16px;
}

.detail-heading h2,
.detail-heading p,
.matrix-title h3,
.matrix-title p {
  margin: 0;
}

.detail-heading h2 {
  margin-top: 4px;
  color: #172033;
  font-size: 23px;
}

.detail-heading h2 span {
  color: #2563eb;
}

.detail-heading p:not(.detail-kicker),
.matrix-title p {
  margin-top: 5px;
  color: #667085;
  font-size: 13px;
}

.detail-kicker {
  color: #2563eb;
  font-size: 11px;
  font-weight: 800;
  letter-spacing: 0.1em;
}

.detail-actions,
.period-sources {
  display: flex;
  gap: 10px;
}

.period-sources > * {
  flex: 1;
  min-width: 0;
}

.matrix-card {
  min-width: 0;
  padding: 18px;
  border: 1px solid #e5eaf1;
  border-radius: 12px;
  background: #fff;
}

.matrix-title {
  margin-bottom: 16px;
}

.matrix-title h3 {
  color: #172033;
  font-size: 18px;
}

@media (max-width: 760px) {
  .detail-heading,
  .period-sources {
    align-items: stretch;
    flex-direction: column;
  }
}
</style>
