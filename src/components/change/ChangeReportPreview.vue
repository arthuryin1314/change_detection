<script setup lang="ts">
import { computed, onDeactivated, shallowRef, watch } from 'vue'
import type { AreaUnit } from '@/types/common'
import type { PdfReportQuery } from '@/types/change/pdfReport'
import { useUsersStore } from '@/stores/users'
import { AREA_UNIT_LABELS } from '@/utils/result/areaUnits'
import ChangeReportExport from './ChangeReportExport.vue'

const { source, resultId, unit } = defineProps<{
  source: PdfReportQuery['source']
  resultId: number | string
  unit: AreaUnit
}>()
const users = useUsersStore()
const visible = shallowRef(false)
const selectedUnit = shallowRef<AreaUnit>(unit)
const query = computed<PdfReportQuery>(() => ({ source, result_id: String(resultId), unit: selectedUnit.value }))

function open(): void {
  selectedUnit.value = unit
  visible.value = true
}

function close(): void {
  visible.value = false
}

onDeactivated(close)
watch(() => users.sessionVersion, close)
</script>

<template>
  <el-button
    type="primary"
    plain
    @click="open"
  >
    导出 PDF
  </el-button>
  <el-dialog
    v-if="visible"
    :model-value="true"
    title="PDF 报告"
    width="min(580px, calc(100vw - 24px))"
    append-to-body
    @update:model-value="close"
  >
    <label class="report-unit">
      选择报告单位
      <el-select
        v-model="selectedUnit"
        aria-label="报告单位"
      >
        <el-option
          v-for="(label, areaUnit) in AREA_UNIT_LABELS"
          :key="areaUnit"
          :label="label"
          :value="areaUnit"
        />
      </el-select>
    </label>
    <ChangeReportExport
      :query="query"
      submit-on-open
    />
    <template #footer>
      <el-button @click="close">
        关闭
      </el-button>
    </template>
  </el-dialog>
</template>

<style scoped>
.report-unit {
  display: grid;
  gap: 6px;
  max-width: 180px;
  margin-bottom: 14px;
}
</style>
