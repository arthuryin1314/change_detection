<script setup lang="ts">
import { computed, shallowRef, watch } from 'vue'
import type { CheckboxValueType } from 'element-plus'

const props = defineProps<{
  opacity: number
  hasResult: boolean
  checkedLegends: string[]
}>()

const emit = defineEmits<{
  opacityChange: [value: number]
  checkedLegendsChange: [value: string[]]
}>()

const classLegendItems = [
  { value: 'buildingStructure', color: '#d32f2f', label: '房屋建筑' },
  { value: 'water', color: '#1976d2', label: '水系' },
  { value: 'planting', color: '#fbc02d', label: '种植土地' },
  { value: 'forest', color: '#388e3c', label: '林地' },
  { value: 'road', color: '#6b7280', label: '道路' },
]

const allLegendValues = computed(() => classLegendItems.map(item => item.value))
const checkAll = shallowRef(true)
const isIndeterminate = shallowRef(false)

function handleCheckAllChange(val: CheckboxValueType) {
  emit('checkedLegendsChange', val ? [...allLegendValues.value] : [])
  isIndeterminate.value = false
}

function handleCheckedLegendsChange(value: CheckboxValueType[]) {
  emit('checkedLegendsChange', value as string[])
}

function handleOpacityChange(value: number | number[]) {
  if (typeof value === 'number') emit('opacityChange', value)
}

watch(() => props.checkedLegends, value => {
  const checkedCount = value.length
  const totalCount = allLegendValues.value.length
  checkAll.value = checkedCount === totalCount
  isIndeterminate.value = checkedCount > 0 && checkedCount < totalCount
}, { immediate: true })
</script>
<template>
  <div class="legend-panel">
    <el-card class="legend-panel-card">
      <template #header>
        <div class="card-header">
          <span>地物图例窗</span>
        </div>
      </template>
      <el-checkbox
        v-model="checkAll"
        :indeterminate="isIndeterminate"
        @change="handleCheckAllChange"
      >
        全选
      </el-checkbox>
      <el-checkbox-group
        :model-value="props.checkedLegends"
        class="legend-list"
        @update:model-value="handleCheckedLegendsChange"
      >
        <div
          v-for="item in classLegendItems"
          :key="item.value"
          class="legend-item"
        >
          <div class="legend-content">
            <span
              class="legend-color"
              :style="{ backgroundColor: item.color }"
            />
            <span class="legend-label">{{ item.label }}</span>
          </div>
          <el-checkbox
            class="legend-toggle"
            :label="item.value"
          />
        </div>
      </el-checkbox-group>
      <div class="legend-item transparent-legend-item">
        <div class="legend-content">
          <span class="transparent-swatch" />
          <span class="legend-label">其他（透明背景）</span>
        </div>
      </div>
      <div
        v-if="props.hasResult"
        class="opacity-row"
      >
        <span class="opacity-label">结果透明度</span>
        <el-slider
          :model-value="props.opacity"
          :min="0"
          :max="1"
          :step="0.05"
          @update:model-value="handleOpacityChange"
        />
      </div>
    </el-card>
  </div>
</template>
<style scoped>
.legend-panel {
    position: static;
}

.legend-panel-card {
    width: 300px;
}

.legend-list {
    display: flex;
    flex-direction: column;
    gap: 10px;
}

.legend-item {
    display: flex;
    align-items: center;
    justify-content: space-between;
}

.legend-content {
    display: flex;
    align-items: center;
    gap: 12px;
}

.legend-color {
    width: 14px;
    height: 14px;
    border-radius: 2px;
    flex-shrink: 0;
}

.legend-label {
    font-size: 15px;
    color: #374151;
}

.legend-toggle :deep(.el-checkbox__label) {
    display: none;
}

.transparent-legend-item {
    margin-top: 10px;
}

.transparent-swatch {
    width: 14px;
    height: 14px;
    border: 1px dashed #9ca3af;
    border-radius: 2px;
    flex-shrink: 0;
}

.opacity-row {
    margin-top: 12px;
    display: flex;
    flex-direction: column;
    gap: 6px;
}

.opacity-label {
    font-size: 14px;
    color: #374151;
}
</style>
