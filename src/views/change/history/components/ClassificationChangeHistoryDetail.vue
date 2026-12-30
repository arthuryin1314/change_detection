<script setup lang="ts">
import { onBeforeUnmount, ref } from 'vue'
import { getImageDetails } from '@/api/image/catalog'
import { exportClassificationChangeVector } from '@/api/change/classification'
import ResultVectorExport from '@/components/result/ResultVectorExport.vue'
import type { ChangeHistoryDetail, ChangeResultSnapshot } from '@/types/change/classification'
import type { AreaUnit } from '@/types/common'
import ChangeMatrixSummary from '@/components/change/ChangeMatrixSummary.vue'
import ResultSourceSummary from '@/components/result/ResultSourceSummary.vue'
import ImagePreviewDialog from '@/components/image/ImagePreviewDialog.vue'
import { useHistoryImagePreview } from '@/composables/history/useHistoryImagePreview'
import ChangeReportPreview from '@/components/change/ChangeReportPreview.vue'
import ChangeResultVisualization from '@/components/change/ChangeResultVisualization.vue'
import { comparisonVersionLabels } from '@/utils/change/classificationModel'

defineProps<{ result: ChangeHistoryDetail; unit: AreaUnit }>()
const emit = defineEmits<{ close: []; refresh: [] }>()

const reportPreview = ref<InstanceType<typeof ChangeReportPreview> | null>(null)
const imagePreview = useHistoryImagePreview(getImageDetails)
const imagePreviewView = imagePreview.view
onBeforeUnmount(imagePreview.close)

function imageName(snapshot: ChangeResultSnapshot): string {
  return snapshot.source?.image.name ?? '未记录影像名称'
}

function formatDate(value: string | null): string {
  if (value === null) return '未记录'
  return new Intl.DateTimeFormat('zh-CN', {
    dateStyle: 'medium',
    timeStyle: 'medium',
    hour12: false,
  }).format(new Date(value))
}

function openReport(): void {
  if (reportPreview.value !== null) void reportPreview.value.open()
}

function setImagePreviewVisible(value: boolean): void {
  if (!value) imagePreview.close()
}
</script>

<template>
  <article class="change-detail">
    <header class="detail-heading">
      <div>
        <p class="detail-kicker">
          TRANSITION RESULT #{{ result.result_id }}
        </p>
        <h2>
          {{ imageName(result.before) }}
          <span>→</span>
          {{ imageName(result.after) }}
        </h2>
        <p>
          计算于 {{ formatDate(result.calculated_at) }}
        </p>
      </div>
      <div class="detail-actions">
        <ResultVectorExport
          :key="result.result_id"
          :result-id="result.result_id"
          filename-prefix="classification-change"
          :download-file="exportClassificationChangeVector"
        />
        <el-button @click="emit('close')">
          返回列表
        </el-button>
        <el-button
          type="primary"
          plain
          @click="openReport"
        >
          预览 PDF 报告
        </el-button>
        <el-button @click="emit('refresh')">
          刷新
        </el-button>
      </div>
    </header>

    <p v-if="result.model != null">
      {{ [result.model.name, result.model.version, comparisonVersionLabels[result.model.status]].filter(Boolean).join(' · ') }}
    </p>
    <p v-else-if="!result.model_available">
      原模型不可用，不能用它重新检测。已保存的变化面积表仍可查看。
    </p>

    <div class="period-sources">
      <ResultSourceSummary
        title="变化前"
        :source="result.before.source"
        :image-id="result.before.source_image_id"
        :image-version="result.before.image_content_sha256"
        :model-version="result.before.weight_content_sha256"
        :pipeline-version="result.before.pipeline_version"
        :scheme-version="result.before.classification_scheme_version"
        @open-image="imagePreview.open"
      />
      <ResultSourceSummary
        title="变化后"
        :source="result.after.source"
        :image-id="result.after.source_image_id"
        :image-version="result.after.image_content_sha256"
        :model-version="result.after.weight_content_sha256"
        :pipeline-version="result.after.pipeline_version"
        :scheme-version="result.after.classification_scheme_version"
        @open-image="imagePreview.open"
      />
    </div>

    <section class="matrix-card">
      <div class="matrix-title">
        <h3>地物变化转移矩阵</h3>
        <p>行表示变化前，列表示变化后；统计范围为两期共同有效区域。</p>
      </div>
      <ChangeMatrixSummary
        :result="result"
        :unit="unit"
      />
      <ChangeResultVisualization
        :result="result"
        :unit="unit"
        scene="changeHistory"
        resource-source="history"
      />
    </section>
  </article>

  <ChangeReportPreview
    ref="reportPreview"
    :result-id="result.result_id"
    :unit="unit"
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

.detail-actions {
  align-items: center;
  flex-wrap: wrap;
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
