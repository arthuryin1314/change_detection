<script setup lang="ts">
import { shallowRef } from 'vue'
import type { ModelType } from '@/types/model/catalog'

defineProps<{ modelType: ModelType | null }>()
const emit = defineEmits<{ search: [keyword: string]; filter: [type: ModelType | null] }>()
const keyword = shallowRef('')
</script>

<template>
  <div class="catalog-filters">
    <el-input
      v-model="keyword"
      aria-label="搜索模型名称"
      placeholder="搜索模型名称"
      clearable
      @keyup.enter="emit('search', keyword)"
      @clear="emit('search', '')"
    />
    <el-button @click="emit('search', keyword)">
      搜索
    </el-button>
    <el-select
      :model-value="modelType === null ? '' : modelType"
      aria-label="模型类型"
      placeholder="全部类型"
      @update:model-value="emit('filter', $event === '' ? null : $event)"
    >
      <el-option
        label="全部类型"
        value=""
      />
      <el-option
        label="地物识别"
        value="land-cover"
      />
      <el-option
        label="变化检测"
        value="change-detection"
      />
    </el-select>
  </div>
</template>

<style scoped>
.catalog-filters { display: flex; gap: 12px; align-items: center; }
.catalog-filters :deep(.el-input) { max-width: 400px; }
.catalog-filters :deep(.el-select) { width: 180px; }
</style>
