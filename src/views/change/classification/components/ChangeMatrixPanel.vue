<script setup lang="ts">
import { computed } from 'vue'
import ChangeMatrixSummary from '@/components/change/ChangeMatrixSummary.vue'
import ChangeResultVisualization from '@/components/change/ChangeResultVisualization.vue'
import type { AreaUnit } from '@/types/common'
import type { ChangeMatrixState } from '../changeSession'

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
  if (props.state.kind === 'query-paused') return '重新提交'
  if (props.state.kind === 'failed' && props.state.retryable) return '重试任务'
  if (props.state.kind === 'ready' || props.state.kind === 'failed') return '重新检测'
  return '开始检测'
})

const periodFailures = computed(() => {
  if (props.state.kind !== 'failed' || props.state.periods === undefined) return []
  return Object.entries(props.state.periods).map(([period, detail]) => ({
    period: period === 'before' ? '变化前' : '变化后',
    reason: detail.reason,
  }))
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
      v-else
      v-loading="state.kind === 'calculating'"
      class="matrix-status"
    >
      <template v-if="state.kind === 'idle'">
        <strong>等待选择两期输入</strong>
        <p>选择两期影像和共用模型后，系统会在一个任务中完成识别复用、缺失补算与变化矩阵。</p>
      </template>
      <template v-else-if="state.kind === 'calculating'">
        <strong>正在提交变化分析任务…</strong>
        <p>页面会保存本次请求标识，并在后台继续执行。</p>
      </template>
      <template v-else-if="state.kind === 'confirming'">
        <strong>正在确认服务端执行结果</strong>
        <p role="status">
          {{ state.reason }}
        </p>
      </template>
      <template v-else-if="state.kind === 'query-paused'">
        <strong>已暂停自动查询</strong>
        <p role="status">
          {{ state.reason }}
        </p>
        <p>旧任务可能仍在运行。重新提交会使用新的请求编号。</p>
      </template>
      <template v-else>
        <strong>变化分析未完成</strong>
        <p>{{ state.reason }}</p>
        <p v-if="state.retryable">
          此任务可以重试，重试会使用新的请求标识并保留原任务记录。
        </p>
        <p
          v-for="item in periodFailures"
          :key="item.period"
          class="period-failure"
        >
          {{ item.period }}：{{ item.reason }}
        </p>
      </template>
    </div>

    <p class="registration-notice">
      输入影像须已完成内容配准；系统仅统一坐标系、分辨率与网格原点，不会纠正内容位置偏移。
      单期面积按各期原始分类网格统计；矩阵按共同有效区的统一分析网格统计，范围和最近邻重采样均可能造成面积差异。
      分析网格以目标像元中心判断有效性，选中的像元按完整像元地表面积计入。
    </p>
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

.period-failure {
  color: #b42318;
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
