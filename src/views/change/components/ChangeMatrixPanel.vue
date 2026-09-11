<script setup lang="ts">
import { computed } from 'vue'
import type { ChangeMatrixState } from '../changeSession'
import { AREA_UNIT_LABELS, formatAreaFromM2, type AreaUnit } from '@/utils/areaUnits'

const props = defineProps<{
  state: ChangeMatrixState
  unit: AreaUnit
  canDetect: boolean
}>()

const emit = defineEmits<{
  detect: []
  refresh: []
}>()

const isBusy = computed(() => (
  props.state.kind === 'calculating' || props.state.kind === 'confirming'
))

const matrixRows = computed(() => {
  const state = props.state
  if (state.kind !== 'ready') return []
  return state.result.classes.map((classDefinition, rowIndex) => ({
    id: classDefinition.id,
    name: classDefinition.name,
    values: state.result.matrix_m2[rowIndex].map(
      value => formatAreaFromM2(value, props.unit),
    ),
  }))
})

const classes = computed(() => (
  props.state.kind === 'ready' ? props.state.result.classes : []
))

const commonArea = computed(() => (
  props.state.kind === 'ready'
    ? formatAreaFromM2(props.state.result.common_valid_area_m2, props.unit)
    : ''
))

const analysisGrid = computed(() => {
  const state = props.state
  if (state.kind !== 'ready' || state.result.analysis === undefined) return null
  const analysis = state.result.analysis
  return {
    crs: state.result.grid.crs,
    resolution: analysis.resolution?.join(' × '),
    reference: analysis.reference_period === undefined
      ? undefined
      : analysis.reference_period === 'before' ? '变化前' : '变化后',
    aligned: analysis.alignment_mode === 'WARPED',
  }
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
          v-if="state.kind === 'confirming'"
          plain
          @click="emit('refresh')"
        >
          继续查询
        </el-button>
        <el-button
          type="primary"
          :loading="state.kind === 'calculating'"
          :disabled="!canDetect || isBusy"
          @click="emit('detect')"
        >
          {{ state.kind === 'failed' && state.retryable ? '重试任务' : state.kind === 'ready' || state.kind === 'failed' ? '重新检测' : '开始检测' }}
        </el-button>
      </div>
    </div>

    <div
      v-if="state.kind === 'ready'"
      class="matrix-content"
    >
      <div class="summary-card">
        <span>共同有效面积</span>
        <strong>{{ commonArea }}</strong>
        <small>{{ AREA_UNIT_LABELS[unit] }}</small>
      </div>
      <dl
        v-if="analysisGrid !== null"
        class="grid-summary"
      >
        <div>
          <dt>分析坐标系</dt>
          <dd>{{ analysisGrid.crs }}</dd>
        </div>
        <div v-if="analysisGrid.resolution !== undefined">
          <dt>分析分辨率</dt>
          <dd>{{ analysisGrid.resolution }}</dd>
        </div>
        <div v-if="analysisGrid.reference !== undefined">
          <dt>参考网格</dt>
          <dd>{{ analysisGrid.reference }}{{ analysisGrid.aligned ? '（已自动统一网格）' : '（同网格直接读取）' }}</dd>
        </div>
      </dl>
      <div class="matrix-scroll">
        <table>
          <thead>
            <tr>
              <th class="axis-cell">
                前期 ＼ 后期
              </th>
              <th
                v-for="item in classes"
                :key="item.id"
              >
                {{ item.name }}
              </th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="row in matrixRows"
              :key="row.id"
            >
              <th>{{ row.name }}</th>
              <td
                v-for="(value, columnIndex) in row.values"
                :key="columnIndex"
                :class="{ diagonal: row.id === columnIndex }"
              >
                <strong>{{ value }}</strong>
                <small>{{ AREA_UNIT_LABELS[unit] }}</small>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <p class="matrix-note">
        对角线表示类别未变化面积；矩阵总和仅覆盖双方有效掩膜的交集。
      </p>
    </div>

    <div
      v-else
      v-loading="isBusy"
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
        <p>{{ state.reason }}</p>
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

.matrix-content {
  margin-top: 20px;
}

.summary-card {
  display: inline-flex;
  padding: 10px 14px;
  align-items: baseline;
  gap: 8px;
  border-radius: 10px;
  background: #eff6ff;
  color: #1e3a8a;
}

.grid-summary {
  display: flex;
  margin: 14px 0 0;
  gap: 12px;
  flex-wrap: wrap;
}

.grid-summary div {
  min-width: 180px;
  padding: 10px 12px;
  border-radius: 10px;
  background: #f8fafc;
}

.grid-summary dt,
.grid-summary dd {
  margin: 0;
}

.grid-summary dt {
  color: #667085;
  font-size: 12px;
}

.grid-summary dd {
  margin-top: 4px;
  color: #344054;
  font-size: 13px;
  font-weight: 700;
  overflow-wrap: anywhere;
}

.summary-card strong {
  font-size: 19px;
}

.summary-card small,
td small {
  color: #667085;
}

.matrix-scroll {
  margin-top: 14px;
  overflow-x: auto;
}

table {
  width: 100%;
  min-width: 920px;
  border-spacing: 0;
  border-collapse: separate;
  border: 1px solid #dbe3ee;
  border-radius: 10px;
  font-size: 13px;
}

th,
td {
  padding: 11px 9px;
  border-right: 1px solid #e5eaf1;
  border-bottom: 1px solid #e5eaf1;
  text-align: right;
}

th {
  background: #f8fafc;
  color: #344054;
}

thead th,
tbody th {
  text-align: left;
}

tr:last-child > * {
  border-bottom: 0;
}

tr > *:last-child {
  border-right: 0;
}

td strong,
td small {
  display: block;
  font-variant-numeric: tabular-nums;
}

td.diagonal {
  background: #ecfdf3;
  color: #166534;
}

.matrix-note,
.registration-notice {
  color: #667085;
  font-size: 13px;
}

.matrix-note {
  margin: 12px 0 0;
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
