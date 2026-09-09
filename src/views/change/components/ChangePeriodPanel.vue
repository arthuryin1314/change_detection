<script setup lang="ts">
import { computed } from 'vue'
import ImageSelectionTable from '@/components/image/ImageSelectionTable.vue'
import type { ImageRecord } from '@/types/image'
import { AREA_UNIT_LABELS, formatAreaFromM2, type AreaUnit } from '@/utils/areaUnits'
import type { ChangePeriodState } from '../changeSession'

const props = defineProps<{
  title: string
  state: ChangePeriodState
  selectedImage: ImageRecord | null
  modelSelected: boolean
  unit: AreaUnit
}>()

const emit = defineEmits<{
  select: [image: ImageRecord]
  refresh: []
  retryAreas: []
}>()

const CLASS_COLORS = ['#000000', '#0000ff', '#008000', '#808080', '#00ff00', '#ff0000']

const isBusy = computed(() => (
  props.state.kind === 'resolving' || props.state.kind === 'calculating'
))
const canRefresh = computed(() => (
  props.selectedImage !== null && props.modelSelected && !isBusy.value
))
const selectedImageId = computed(() => (
  props.selectedImage === null ? null : props.selectedImage.id
))
const selectedImageName = computed(() => (
  props.selectedImage === null ? '尚未选择影像' : props.selectedImage.image_name
))

const statusMessage = computed(() => {
  if (props.selectedImage === null) return '请选择本期影像。'
  if (!props.modelSelected) return '请选择两期共用的识别模型。'
  switch (props.state.kind) {
  case 'empty':
    return '等待查询识别结果。'
  case 'resolving':
    return '正在按完整身份查询已有识别结果…'
  case 'missing':
    return '未找到与当前影像及模型完整匹配的识别结果。'
  case 'processing':
    return '匹配的识别结果仍在处理中，请稍后重新查询。'
  case 'failed':
  case 'busy':
  case 'unavailable':
  case 'area-failed':
    return props.state.reason
  case 'calculating':
    return '正在从已保存的分类栅格统计面积…'
  case 'ready':
    return ''
  }
  throw new Error('未知的面积状态')
})

const areaRows = computed(() => {
  const state = props.state
  if (state.kind !== 'ready') return []
  return state.classes.map((classDefinition, index) => ({
    id: classDefinition.id,
    name: classDefinition.name,
    color: CLASS_COLORS[classDefinition.id],
    value: formatAreaFromM2(state.classAreaM2[index], props.unit),
  }))
})
</script>

<template>
  <section class="period-panel">
    <div class="period-heading">
      <div>
        <p class="period-kicker">
          {{ title }}
        </p>
        <h2>{{ selectedImageName }}</h2>
      </div>
      <el-button
        text
        type="primary"
        :disabled="!canRefresh"
        @click="emit('refresh')"
      >
        重新查询
      </el-button>
    </div>

    <ImageSelectionTable
      :selected-image-id="selectedImageId"
      @select="emit('select', $event)"
    />

    <div class="area-section">
      <div class="area-heading">
        <div>
          <h3>六类面积</h3>
          <p>统计范围：整幅有效区域</p>
        </div>
        <el-tag
          v-if="state.kind === 'ready'"
          type="success"
          effect="plain"
        >
          已匹配
        </el-tag>
      </div>

      <div
        v-if="state.kind === 'ready'"
        class="area-list"
      >
        <div
          v-for="row in areaRows"
          :key="row.id"
          class="area-row"
        >
          <span
            class="class-swatch"
            :style="{ backgroundColor: row.color }"
          />
          <span class="class-name">{{ row.name }}</span>
          <strong>{{ row.value }}</strong>
          <span class="unit-label">{{ AREA_UNIT_LABELS[unit] }}</span>
        </div>
      </div>

      <div
        v-else
        v-loading="isBusy"
        class="status-card"
      >
        <p>{{ statusMessage }}</p>
        <el-button
          v-if="state.kind === 'area-failed'"
          type="primary"
          plain
          @click="emit('retryAreas')"
        >
          重试面积统计
        </el-button>
      </div>
    </div>
  </section>
</template>

<style scoped>
.period-panel {
  min-width: 0;
  padding: 22px;
  border: 1px solid #dbe3ee;
  border-radius: 16px;
  background: #ffffff;
  box-shadow: 0 12px 32px rgba(15, 23, 42, 0.07);
}

.period-heading,
.area-heading,
.area-row {
  display: flex;
  align-items: center;
}

.period-heading,
.area-heading {
  justify-content: space-between;
  gap: 16px;
}

.period-heading {
  margin-bottom: 18px;
}

.period-kicker {
  margin: 0 0 4px;
  color: #2563eb;
  font-size: 13px;
  font-weight: 700;
  letter-spacing: 0.08em;
}

h2,
h3,
p {
  margin: 0;
}

h2 {
  color: #172033;
  font-size: 20px;
}

.area-section {
  margin-top: 22px;
  padding-top: 18px;
  border-top: 1px solid #e5eaf1;
}

.area-heading h3 {
  color: #172033;
  font-size: 17px;
}

.area-heading p {
  margin-top: 4px;
  color: #667085;
  font-size: 13px;
}

.area-list {
  display: grid;
  gap: 9px;
  margin-top: 16px;
}

.area-row {
  min-height: 42px;
  padding: 0 12px;
  border-radius: 9px;
  background: #f7f9fc;
}

.class-swatch {
  width: 12px;
  height: 12px;
  flex: 0 0 12px;
  border: 1px solid rgba(15, 23, 42, 0.12);
  border-radius: 3px;
}

.class-name {
  flex: 1;
  margin-left: 10px;
  color: #344054;
}

.area-row strong {
  color: #172033;
  font-variant-numeric: tabular-nums;
}

.unit-label {
  width: 58px;
  margin-left: 8px;
  color: #667085;
  font-size: 12px;
  text-align: right;
}

.status-card {
  display: flex;
  min-height: 190px;
  margin-top: 16px;
  padding: 20px;
  align-items: center;
  justify-content: center;
  flex-direction: column;
  gap: 14px;
  border: 1px dashed #cbd5e1;
  border-radius: 10px;
  background: #f8fafc;
  color: #667085;
  text-align: center;
}
</style>
