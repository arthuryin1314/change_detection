<script setup lang="ts">
import { computed } from 'vue'
import type {
  IdentificationAreaStatus,
  IdentificationClassDefinition,
} from '@/types/identification/results'
import { AREA_UNIT_LABELS, formatAreaFromM2 } from '@/utils/result/areaUnits'
import { CLASSIFICATION_CLASS_COLORS } from '@/utils/result/classificationColors'
import type { AreaUnit } from '@/types/common'

const props = withDefaults(defineProps<{
  classes: IdentificationClassDefinition[]
  classAreaM2: number[] | null
  areaStatus: IdentificationAreaStatus
  unit: AreaUnit
  title?: string
  scope?: string
}>(), {
  title: '六类面积',
  scope: '统计范围：整幅有效区域',
})

const rows = computed(() => {
  const values = props.classAreaM2
  if (props.areaStatus !== 'SUCCEEDED' || values === null) return []
  return props.classes.map((classDefinition, index) => ({
    id: classDefinition.id,
    name: classDefinition.name,
    color: CLASSIFICATION_CLASS_COLORS[classDefinition.id],
    value: formatAreaFromM2(values[index], props.unit),
  }))
})

const hasSavedArea = computed(() => rows.value.length === props.classes.length)
</script>

<template>
  <section class="area-summary">
    <div class="area-heading">
      <div>
        <h3>{{ title }}</h3>
        <p>{{ scope }}</p>
      </div>
      <el-tag
        v-if="hasSavedArea"
        type="success"
        effect="plain"
      >
        已保存
      </el-tag>
    </div>

    <div
      v-if="hasSavedArea"
      class="area-list"
    >
      <div
        v-for="row in rows"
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
      class="area-empty"
    >
      识别结果已保存，但没有保存各类地物的面积统计。
    </div>
  </section>
</template>

<style scoped>
.area-summary {
  min-width: 0;
}

.area-heading,
.area-row {
  display: flex;
  align-items: center;
}

.area-heading {
  justify-content: space-between;
  gap: 16px;
}

h3,
p {
  margin: 0;
}

h3 {
  color: #172033;
  font-size: 17px;
}

p {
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

.area-empty {
  display: grid;
  min-height: 120px;
  margin-top: 16px;
  place-items: center;
  border: 1px dashed #cbd5e1;
  border-radius: 10px;
  background: #f8fafc;
  color: #667085;
}
</style>
