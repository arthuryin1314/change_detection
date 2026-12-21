<script setup lang="ts">
import { usePreferencesStore } from '@/stores/preferences'
import { AREA_UNIT_LABELS } from '@/utils/result/areaUnits'

const preferences = usePreferencesStore()
</script>

<template>
  <label class="area-unit-control">
    <span>显示单位</span>
    <el-select
      :model-value="preferences.areaUnit"
      aria-label="显示单位"
      @update:model-value="preferences.setAreaUnit"
    >
      <el-option
        v-for="(label, unit) in AREA_UNIT_LABELS"
        :key="unit"
        :label="label"
        :value="unit"
      />
    </el-select>
  </label>
</template>

<style scoped>
.area-unit-control {
  display: grid;
  gap: 5px;
  color: #475467;
  font-size: 12px;
  font-weight: 700;
}

.area-unit-control :deep(.el-select) {
  width: 130px;
}
</style>
