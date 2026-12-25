<script setup lang="ts">
import { computed, shallowRef } from 'vue'
import type { ModelType } from '@/types/model/catalog'

defineProps<{ modelType: ModelType | null }>()
const emit = defineEmits<{ search: [keyword: string]; filter: [type: ModelType | null] }>()
const keyword = shallowRef('')
const keywordLimit = 255
const searchKeyword = computed(() => keyword.value.trim())
const keywordTooLong = computed(() => [...searchKeyword.value].length > keywordLimit)

function search(): void {
  if (!keywordTooLong.value) emit('search', searchKeyword.value)
}
</script>

<template>
  <div class="catalog-filters">
    <el-input
      v-model="keyword"
      aria-label="搜索模型名称"
      aria-describedby="model-search-help"
      :aria-invalid="keywordTooLong"
      placeholder="搜索模型名称"
      clearable
      @keyup.enter="search"
      @clear="emit('search', '')"
    />
    <el-button @click="search">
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
  <p
    id="model-search-help"
    class="search-help"
  >
    搜索模型名称，最多 {{ keywordLimit }} 个字符，例如“南通地物识别”。清空可查看当前类型的全部模型。
  </p>
  <p
    v-if="keywordTooLong"
    role="alert"
    class="search-error"
  >
    请将搜索词缩短到 {{ keywordLimit }} 个字符以内，当前仍显示上次查询结果。
  </p>
</template>

<style scoped>
.catalog-filters {
  display: flex;
  gap: 12px;
  align-items: center;
}

.catalog-filters :deep(.el-input) {
  max-width: 400px;
}

.catalog-filters :deep(.el-select) {
  width: 180px;
}

.search-help, .search-error {
  margin: 6px 0 0;
  font-size: 13px;
}

.search-help {
  color: var(--el-text-color-secondary);
}

.search-error {
  color: var(--el-color-danger);
}
</style>
