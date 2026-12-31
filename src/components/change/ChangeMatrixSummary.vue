<script setup lang="ts">
import { computed, onActivated, onBeforeUnmount, onDeactivated, useTemplateRef, watch } from 'vue'
import type { ChangeResultDetail } from '@/types/change/classification'
import { AREA_UNIT_LABELS, formatAreaFromM2 } from '@/utils/result/areaUnits'
import type { AreaUnit } from '@/types/common'
import { changeMappingLabel } from '@/utils/change/classificationProgress'
import { markClassificationChangeVisible } from '@/utils/change/classificationTiming'
import { getPublicErrorMessage } from '@/utils/http/apiError'

const props = defineProps<{
  result: ChangeResultDetail
  unit: AreaUnit
  measureVisibility?: boolean
}>()

const matrixTable = useTemplateRef<HTMLTableElement>('matrixTable')
let visibilityFrame: number | undefined
let visibleMatrix: string | undefined

function cancelVisibilityCheck(): void {
  if (visibilityFrame === undefined) return
  window.cancelAnimationFrame(visibilityFrame)
  visibilityFrame = undefined
}

function scheduleVisibilityCheck(): void {
  cancelVisibilityCheck()
  if (typeof window === 'undefined' || !props.measureVisibility || !matrixTable.value?.isConnected) return
  const result = props.result
  const identity = `${result.request_id}:${result.result_id}`
  if (visibleMatrix === identity) return
  // The second frame gives the already-updated table a chance to be painted.
  visibilityFrame = window.requestAnimationFrame(() => {
    visibilityFrame = window.requestAnimationFrame(() => {
      visibilityFrame = undefined
      if (matrixTable.value?.isConnected) {
        visibleMatrix = identity
        markClassificationChangeVisible('matrix-visible', result)
      }
    })
  })
}

watch(
  [matrixTable, () => props.result.request_id, () => props.result.result_id, () => props.measureVisibility],
  scheduleVisibilityCheck,
  { flush: 'post' },
)
onActivated(scheduleVisibilityCheck)
onDeactivated(cancelVisibilityCheck)
onBeforeUnmount(cancelVisibilityCheck)

const dateFormat = new Intl.DateTimeFormat('zh-CN', {
  dateStyle: 'medium',
  timeStyle: 'medium',
  hour12: false,
})
const calculatedTime = computed(() => {
  const date = new Date(props.result.calculated_at)
  return Number.isFinite(date.getTime()) ? dateFormat.format(date) : '未记录'
})
const mappingLabel = computed(() => changeMappingLabel(props.result))
const mappingMessage = computed(() => getPublicErrorMessage(props.result.mapping_message))

const matrixRows = computed(() => props.result.classes.map((classDefinition, rowIndex) => ({
  id: classDefinition.id,
  name: classDefinition.name,
  values: props.result.matrix_m2[rowIndex].map(
    value => formatAreaFromM2(value, props.unit),
  ),
})))

const commonArea = computed(() => (
  formatAreaFromM2(props.result.common_valid_area_m2, props.unit)
))

const hasNoChanges = computed(() => {
  const matrix = props.result.matrix_m2
  return props.result.common_valid_area_m2 > 0
    && matrix.some((row, index) => row[index] > 0)
    && matrix.every((row, index) => row.every((area, column) => index === column || area === 0))
})

const gridDetails = computed(() => {
  const grid = props.result.grid
  const analysis = props.result.analysis
  if (grid === undefined && analysis === undefined) return null
  let resolution = analysis === undefined ? null : analysis.resolution
  if (resolution === null && grid !== undefined) {
    resolution = [Math.abs(grid.transform[0]), Math.abs(grid.transform[4])]
  }
  return {
    crs: grid === undefined ? null : grid.crs,
    resolution,
    size: grid === undefined ? null : `${grid.width} × ${grid.height}`,
    bounds: grid === undefined ? null : grid.bounds.join(', '),
    transform: grid === undefined ? null : grid.transform.join(', '),
    reference: analysis === undefined || analysis.reference_period === undefined
      ? null
      : analysis.reference_period === 'before' ? '变化前' : '变化后',
    alignmentMode: analysis === undefined || analysis.alignment_mode === undefined
      ? null
      : analysis.alignment_mode,
  }
})
</script>

<template>
  <div class="matrix-content">
    <p class="matrix-note">
      计算于 <time :datetime="result.calculated_at">{{ calculatedTime }}</time>
    </p>
    <p
      v-if="mappingLabel !== null"
      class="matrix-mapping-status"
      role="status"
    >
      {{ mappingLabel }}
      <template v-if="mappingMessage !== undefined">
        · {{ mappingMessage }}
      </template>
    </p>
    <p
      v-if="hasNoChanges"
      class="no-changes"
      role="status"
    >
      {{ result.mapping_status == null || result.mapping_status === 'SUCCEEDED'
        ? '检测完成，未发现变化（0 个图斑）'
        : '变化面积表已保存，未发现地物类别变化。' }}
    </p>
    <div class="summary-card">
      <span>共同有效面积</span>
      <strong>{{ commonArea }}</strong>
      <small>{{ AREA_UNIT_LABELS[unit] }}</small>
    </div>
    <dl
      v-if="gridDetails !== null"
      class="grid-summary"
    >
      <div v-if="gridDetails.crs !== null">
        <dt>分析坐标系</dt>
        <dd>{{ gridDetails.crs }}</dd>
      </div>
      <div v-if="gridDetails.resolution !== null">
        <dt>分析分辨率</dt>
        <dd>{{ gridDetails.resolution.join(' × ') }}</dd>
      </div>
      <div v-if="gridDetails.size !== null">
        <dt>分析栅格尺寸</dt>
        <dd>{{ gridDetails.size }}</dd>
      </div>
      <div v-if="gridDetails.reference !== null">
        <dt>参考网格</dt>
        <dd>
          {{ gridDetails.reference }}{{ gridDetails.alignmentMode === 'WARPED' ? '（已自动统一网格）' : gridDetails.alignmentMode === 'DIRECT' ? '（两期网格一致，无需调整）' : '' }}
        </dd>
      </div>
      <div
        v-if="gridDetails.bounds !== null"
        class="wide-detail"
      >
        <dt>分析范围</dt>
        <dd>{{ gridDetails.bounds }}</dd>
      </div>
      <div
        v-if="gridDetails.transform !== null"
        class="wide-detail"
      >
        <dt>仿射变换</dt>
        <dd>{{ gridDetails.transform }}</dd>
      </div>
    </dl>
    <p
      v-else
      class="missing-grid"
    >
      这条记录没有保存用于计算的地图网格信息。仍可查看下方的变化面积表。
    </p>
    <div class="matrix-scroll">
      <table ref="matrixTable">
        <thead>
          <tr>
            <th class="axis-cell">
              前期 ＼ 后期
            </th>
            <th
              v-for="item in result.classes"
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
      表格只统计两张影像中都有有效数据的区域。对角线表示地物类别没有变化的面积。
    </p>
  </div>
</template>

<style scoped>
.matrix-content {
  min-width: 0;
}

.no-changes {
  margin: 0 0 12px;
  color: #166534;
  font-weight: 700;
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

.summary-card strong {
  font-size: 19px;
}

.summary-card small,
td small {
  color: #667085;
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

.grid-summary .wide-detail {
  flex: 1 1 360px;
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

.missing-grid {
  margin: 14px 0 0;
  color: #667085;
  font-size: 13px;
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

.matrix-note {
  margin: 12px 0 0;
  color: #667085;
  font-size: 13px;
}

.matrix-mapping-status {
  margin: 8px 0 12px;
  color: #435c79;
  font-weight: 700;
}
</style>
