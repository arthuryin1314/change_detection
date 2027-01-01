<script setup lang="ts">
import { computed } from 'vue'
import ChangeMappingActions from '@/components/change/ChangeMappingActions.vue'
import ChangeMatrixSummary from '@/components/change/ChangeMatrixSummary.vue'
import ChangeResultVisualization from '@/components/change/ChangeResultVisualization.vue'
import ResultVectorExport from '@/components/result/ResultVectorExport.vue'
import TaskAdmissionNotice from '@/components/result/TaskAdmissionNotice.vue'
import type { AreaUnit } from '@/types/common'
import type { ChangeModelSelection, ChangeResultModel, ChangeTaskMetadata } from '@/types/change/classification'
import { resultModelVersionLabels } from '@/utils/model/resultModel'
import { stoppedInferenceMessage } from '@/utils/result/inferenceProgress'
import {
  canShowChangeMap, changeProcessingPhases, changeReportUnavailableReason, changeVectorSubmissionUnavailableReason,
} from '@/utils/change/classificationProgress'
import type { ChangeMatrixState } from '../changeSession'
import ChangeAnalysisProgress from './ChangeAnalysisProgress.vue'

const props = defineProps<{
  state: ChangeMatrixState
  taskId: number | null
  unit: AreaUnit
  canDetect: boolean
  canRetry: boolean
  querying: boolean
  selectedVersion: ChangeModelSelection | null
  actualModel: ChangeResultModel | null
  disposition: ChangeTaskMetadata['disposition']
  currentVersion: ChangeModelSelection | null
  retryUnavailableReason: string | null
  retryFeedback: string | null
  inputUnavailableReason: string | null
}>()

const emit = defineEmits<{
  detect: []
  retry: []
  refresh: []
}>()

const canQuery = computed(() => (
  props.state.kind === 'calculating' || props.state.kind === 'confirming'
  || props.state.kind === 'query-paused' || props.state.kind === 'failed' || props.state.kind === 'partial'
  || (props.state.kind === 'ready' && props.state.result.mapping_attempt_id !== undefined)
))
const result = computed(() => 'result' in props.state ? props.state.result : undefined)
const acceptedTaskId = computed(() => {
  const { state } = props
  switch (state.kind) {
  case 'idle':
  case 'calculating':
  case 'rejected':
  case 'deleted':
    return null
  case 'confirming':
  case 'query-paused':
    return state.progress === undefined ? null : props.taskId
  default:
    return props.taskId
  }
})
const taskProcessing = computed(() => {
  const { state } = props
  if (state.kind !== 'confirming' && state.kind !== 'query-paused') return false
  const phase = state.progress?.phase
  return phase !== undefined && !['SUCCEEDED', 'FAILED', 'CANCELLED', 'STOPPED'].includes(phase)
})
const detectLabel = computed(() => {
  if (['failed', 'cancelled', 'stopped'].includes(props.state.kind)) return '使用当前版本新建检测'
  if (props.state.kind === 'partial') return '按当前条件提交'
  if (props.state.kind === 'ready' || props.state.kind === 'deleted') return '重新检测'
  return '开始检测'
})
const retryNotice = computed(() => {
  const { retryFeedback, retryUnavailableReason, inputUnavailableReason } = props
  if (retryFeedback === null) return null
  const sentence = retryFeedback.replace(/[。！]$/, '')
  return [retryUnavailableReason, inputUnavailableReason].some(reason => reason?.replace(/[。！]$/, '') === sentence)
    ? null
    : retryFeedback
})

const progress = computed(() => {
  const state = props.state
  if (state.kind === 'calculating') {
    return { phase: 'SUBMITTING', message: '正在提交变化分析任务，请暂时留在本页。' }
  }
  if ((state.kind === 'confirming' || state.kind === 'query-paused') && state.progress !== undefined) {
    const { phase, periods, updatedAt, failureReason } = state.progress
    if (failureReason !== undefined) {
      return { phase, message: `上次查到检测失败。 ${failureReason}`, periods, updatedAt, notice: state.reason }
    }
    if (phase === 'SUCCEEDED') {
      return { phase, message: '检测已完成，正在查询已保存结果。', periods, updatedAt, notice: state.reason }
    }
    if (phase === 'STOPPING' || phase === 'STOPPED') {
      return { phase, message: stoppedInferenceMessage(phase, undefined), periods, updatedAt, notice: state.reason }
    }
    const phaseMessage = changeProcessingPhases.get(phase)?.message ?? '变化分析正在后台处理。'
    let message = phaseMessage
    if (state.result !== undefined) {
      message = '变化面积表已保存，可换单位或到“变化历史”查看。PDF 报告、矢量和 ZIP 生成需等待制图。'
    } else if (acceptedTaskId.value === null) {
      message = `${phaseMessage}任务已受理，可离开本页。可在“消息与任务中心”跟进，完成后可在“变化历史”查看结果。`
    }
    return { phase, message, periods, updatedAt, notice: state.reason }
  }
  if (state.kind === 'ready') {
    return { phase: 'SUCCEEDED', message: '变化分析已完成', periods: state.periods }
  }
  if (state.kind === 'partial') {
    const message = [
      '部分完成。变化面积表已保存，按相同条件再次提交会复用这份面积表。',
      changeReportUnavailableReason(state.result.mapping_status),
      changeVectorSubmissionUnavailableReason(state.result),
    ].filter(Boolean).join(' ')
    return {
      phase: 'PARTIAL',
      message,
      periods: state.periods,
    }
  }
  if (state.kind === 'failed') {
    return { phase: 'FAILED', message: state.reason, periods: state.periods }
  }
  if (state.kind === 'cancelled') return { phase: 'CANCELLED', message: '已取消排队' }
  if (state.kind === 'stopped') {
    return { phase: 'STOPPED', message: stoppedInferenceMessage('STOPPED', state.preservesSharedWork), periods: state.periods }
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
        <slot name="task-actions" />
        <el-button
          v-if="canQuery"
          plain
          :loading="querying"
          @click="emit('refresh')"
        >
          立即查询
        </el-button>
        <el-button
          v-if="state.kind === 'failed'"
          id="classification-retry"
          plain
          :disabled="!canRetry || querying"
          @click="emit('retry')"
        >
          重试原任务
        </el-button>
        <el-button
          id="classification-create"
          type="primary"
          :loading="state.kind === 'calculating'"
          :disabled="!canDetect"
          @click="emit('detect')"
        >
          {{ detectLabel }}
        </el-button>
      </div>
    </div>

    <p
      v-if="disposition === 'MERGED' || disposition === 'REUSED'"
      class="model-status"
      role="status"
    >
      {{ disposition === 'MERGED' ? '已关联正在处理的相同任务。'
        : result?.mapping_status !== undefined && !canShowChangeMap(result.mapping_status)
          ? '已使用同一任务保存的变化面积表。' : '已使用符合条件的完整成果。' }}
    </p>
    <p
      v-if="actualModel !== null"
      class="model-status"
    >
      实际受理模型 {{ [actualModel.name, actualModel.version].filter(Boolean).join(' · ') || '未记录名称' }}
      · {{ resultModelVersionLabels[actualModel.status] }}
    </p>
    <p
      v-if="selectedVersion !== null && actualModel?.version_id != null && selectedVersion.version_id !== actualModel.version_id"
      class="model-status"
    >
      选择时版本为 {{ selectedVersion.version }}，任务已按实际受理版本处理。
    </p>
    <p
      v-else-if="selectedVersion !== null && actualModel === null && state.kind !== 'idle'"
      class="model-status"
    >
      选择时版本为 {{ selectedVersion.version }}。
    </p>
    <div
      v-if="state.kind === 'failed'"
      class="model-status"
    >
      <p v-if="canRetry">
        重试沿用原任务和原版本，只补未完成的部分。
      </p>
      <p v-else-if="inputUnavailableReason === null || retryUnavailableReason !== inputUnavailableReason">
        {{ retryUnavailableReason ?? '暂时无法按原任务重试。' }}
      </p>
      <p v-if="currentVersion !== null && canDetect">
        新建将沿用两期影像和顺序，统一使用 {{ currentVersion.version }}，并保留原失败记录。
      </p>
      <p v-else-if="currentVersion === null">
        暂无可用的当前版本，请查询最新状态或选择可用模型。
      </p>
      <p v-if="inputUnavailableReason !== null">
        {{ inputUnavailableReason }}
      </p>
    </div>
    <div
      v-if="state.kind === 'stopped'"
      class="model-status"
    >
      <p v-if="canDetect && currentVersion !== null">
        新建将沿用所选影像和顺序，统一使用 {{ currentVersion.version }}。符合条件的已保存成果可以复用。
      </p>
      <p v-else-if="inputUnavailableReason !== null">
        {{ inputUnavailableReason }}
      </p>
      <p v-else-if="currentVersion === null">
        暂无可用的当前版本，请选择可用模型。
      </p>
    </div>
    <p
      v-if="retryNotice !== null"
      class="model-status"
      role="alert"
    >
      {{ retryNotice }}
    </p>

    <ChangeAnalysisProgress
      v-if="progress !== null"
      v-bind="progress"
    />
    <TaskAdmissionNotice
      v-if="acceptedTaskId !== null"
      :task-id="acceptedTaskId"
      :processing="taskProcessing"
    />

    <ChangeMatrixSummary
      v-if="result !== undefined"
      class="matrix-result"
      :result="result"
      :unit="unit"
      measure-visibility
    />
    <ChangeMappingActions
      v-if="result !== undefined"
      :key="result.result_id"
      :result-id="result.result_id"
      :mapping="result"
      :disabled="state.kind === 'query-paused'"
      @refresh="emit('refresh')"
    />
    <ResultVectorExport
      v-if="result !== undefined"
      :key="result.result_id"
      :result-id="result.result_id"
      source="classification_change"
      :submission-unavailable-reason="changeVectorSubmissionUnavailableReason(result)"
    />
    <ChangeResultVisualization
      v-if="result !== undefined"
      :result="result"
      :unit="unit"
      scene="change"
      resource-source="current"
    />

    <div
      v-if="progress === null"
      class="matrix-status"
    >
      <template v-if="state.kind === 'idle'">
        <strong>请选择变化前、变化后各一张影像，再选择一个共用模型。</strong>
        <p>点“开始检测”后，系统会使用已有的分类结果，自动补做缺少的分类，再统计各类地物的变化面积。</p>
      </template>
      <template v-else-if="state.kind === 'confirming' || state.kind === 'query-paused'">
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
  flex-wrap: wrap;
  gap: 10px;
}

.model-status {
  color: #435c79;
  font-size: 14px;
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
