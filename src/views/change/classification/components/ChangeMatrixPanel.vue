<script setup lang="ts">
import { computed } from 'vue'
import ChangeMatrixSummary from '@/components/change/ChangeMatrixSummary.vue'
import ChangeResultVisualization from '@/components/change/ChangeResultVisualization.vue'
import type { AreaUnit } from '@/types/common'
import type { ChangeMatrixState } from '../changeSession'
import ChangeAnalysisProgress from './ChangeAnalysisProgress.vue'

const props = defineProps<{
  state: ChangeMatrixState
  unit: AreaUnit
  canDetect: boolean
}>()

const emit = defineEmits<{
  detect: []
  refresh: []
}>()

const isConfirmingSubmission = computed(() => (
  props.state.kind === 'confirming' && props.state.phase === 'CONFIRMING_SUBMISSION'
))
const canQuery = computed(() => (
  props.state.kind === 'query-paused'
  || (props.state.kind === 'confirming' && !isConfirmingSubmission.value && props.state.phase !== 'QUERYING')
))
const detectLabel = computed(() => {
  if (props.state.kind === 'failed' && props.state.retryable) return '重试任务'
  if (props.state.kind === 'ready' || props.state.kind === 'failed' || props.state.kind === 'deleted') return '重新检测'
  return '开始检测'
})

const progress = computed(() => {
  const state = props.state
  if (state.kind === 'calculating') {
    return { phase: 'SUBMITTING', message: '正在提交变化分析任务，请暂时留在本页。' }
  }
  if (state.kind === 'confirming' && (state.periods !== undefined || state.phase === 'RESTORING')) {
    const message = state.periods === undefined
      ? state.reason
      : `${state.reason}任务已受理，可离开本页，完成后可在“变化历史”查看结果。`
    return { phase: state.phase, message, periods: state.periods }
  }
  if (state.kind === 'ready') {
    return { phase: 'SUCCEEDED', message: '变化分析已完成', periods: state.periods }
  }
  if (state.kind === 'failed') {
    return { phase: 'FAILED', message: state.reason, periods: state.periods, retryable: state.retryable }
  }
  return null
})
</script>

<template>
  <section class="matrix-panel">
    <div class="matrix-heading">
      <div>
        <p class="matrix-kicker">
          TRANSITION MATRIX
        </p>
        <h2>地物变化转移矩阵</h2>
        <p>行表示变化前，列表示变化后；统计范围为两期共同有效区域。</p>
      </div>
      <div class="matrix-actions">
        <el-button
          v-if="canQuery"
          plain
          @click="emit('refresh')"
        >
          继续查询
        </el-button>
        <el-button
          type="primary"
          :loading="state.kind === 'calculating'"
          :disabled="!canDetect"
          @click="emit('detect')"
        >
          {{ detectLabel }}
        </el-button>
      </div>
    </div>

    <ChangeAnalysisProgress
      v-if="progress !== null"
      v-bind="progress"
    />

    <ChangeMatrixSummary
      v-if="state.kind === 'ready'"
      class="matrix-result"
      :result="state.result"
      :unit="unit"
    />
    <ChangeResultVisualization
      v-if="state.kind === 'ready'"
      :result="state.result"
      :unit="unit"
      scene="change"
      resource-source="current"
    />

    <div
      v-else-if="progress === null"
      class="matrix-status"
    >
      <template v-if="state.kind === 'idle'">
        <strong>请选择变化前、变化后各一张影像，再选择一个共用模型。</strong>
        <p>点“开始检测”后，系统会使用已有的分类结果，自动补做缺少的分类，再统计各类地物的变化面积。</p>
      </template>
      <template v-else-if="state.kind === 'confirming'">
        <p role="status">
          {{ state.reason }}
        </p>
      </template>
      <template v-else-if="state.kind === 'query-paused'">
        <p role="status">
          {{ state.reason }}
        </p>
      </template>
      <template v-else-if="state.kind === 'rejected' || state.kind === 'deleted'">
        <p role="status">
          {{ state.reason }}
        </p>
      </template>
    </div>

    <div class="registration-notice">
      <p>请先确认两张影像中同一条路、同一栋房子的位置能对上。系统会统一地图坐标系和网格，不会自动纠正影像里的地物位置偏移。</p>
      <p>单期面积统计每张影像中能识别的全部区域。变化面积表只统计两张影像都有有效数据的区域，边界处的计算方式也有差异，所以总面积可能不同。</p>
      <details>
        <summary>边界面积怎么算</summary>
        <p>统一前后影像的网格时，按最近邻取值。边界上的小格，中心落在统计范围内就按整格的地表面积计算。</p>
      </details>
    </div>
  </section>
</template>

<style scoped>
.matrix-panel {
  max-width: 1500px;
  margin: 20px auto 0;
  padding: 22px;
  border: 1px solid #dbe3ee;
  border-radius: 16px;
  background: #fff;
  box-shadow: 0 12px 32px rgba(15, 23, 42, 0.07);
}

.matrix-heading {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 20px;
}

.matrix-heading h2,
.matrix-heading p {
  margin: 0;
}

.matrix-heading h2 {
  color: #172033;
  font-size: 21px;
}

.matrix-heading p:not(.matrix-kicker) {
  margin-top: 6px;
  color: #667085;
  font-size: 13px;
}

.matrix-kicker {
  margin-bottom: 4px !important;
  color: #2563eb;
  font-size: 12px;
  font-weight: 800;
  letter-spacing: 0.12em;
}

.matrix-actions {
  display: flex;
  gap: 10px;
}

.matrix-result {
  margin-top: 20px;
}

.matrix-status {
  display: flex;
  min-height: 180px;
  margin-top: 18px;
  padding: 24px;
  align-items: center;
  justify-content: center;
  flex-direction: column;
  gap: 8px;
  border: 1px dashed #cbd5e1;
  border-radius: 10px;
  background: #f8fafc;
  color: #667085;
  text-align: center;
}

.matrix-status strong {
  color: #344054;
}

.matrix-status p {
  margin: 0;
}

.registration-notice {
  margin: 14px 0 0;
  color: #667085;
  font-size: 13px;
}

@media (max-width: 720px) {
  .matrix-heading {
    align-items: stretch;
    flex-direction: column;
  }

  .matrix-actions {
    justify-content: flex-end;
  }
}
</style>
