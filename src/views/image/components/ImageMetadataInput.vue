<script setup lang="ts">
import { onScopeDispose, shallowRef } from 'vue'
import { queryImageMetadataSuggestions } from '@/api/image/catalog'
import type { ImageMetadataField, ImageMetadataSuggestion } from '@/types/image/catalog'

const { field, label, placeholder, signal, selectedLabel = null } = defineProps<{
  field: ImageMetadataField
  label: string
  placeholder: string
  signal: AbortSignal
  selectedLabel?: string | null
}>()
const value = defineModel<string>({ required: true })
const emit = defineEmits<{ select: [item: ImageMetadataSuggestion] }>()
const searchFailed = shallowRef(false)
let pendingSearch: AbortController | undefined

onScopeDispose(() => pendingSearch?.abort())

function fetchSuggestions(query: string, show: (items: ImageMetadataSuggestion[]) => void): void {
  pendingSearch?.abort()
  const search = new AbortController()
  pendingSearch = search
  const requestSignal = AbortSignal.any([signal, search.signal])
  searchFailed.value = false
  // 立即隐藏上一批候选，等输入停顿后再发起查询。
  setTimeout(async () => {
    try {
      if (requestSignal.aborted) return
      const items = await queryImageMetadataSuggestions(field, query.trim(), requestSignal)
      if (!requestSignal.aborted) show(items)
    } catch {
      if (requestSignal.aborted) return
      searchFailed.value = true
      show([])
    } finally {
      if (pendingSearch === search) pendingSearch = undefined
    }
  }, 200)
}

function updateValue(nextValue: string | number): void {
  pendingSearch?.abort()
  pendingSearch = undefined
  searchFailed.value = false
  value.value = String(nextValue)
}

function preventStaleSelection(event: KeyboardEvent): void {
  if (pendingSearch === undefined || event.key !== 'Enter' || event.isComposing) return
  // Element Plus 加载时隐藏旧候选，但仍可能用回车选中旧高亮项。
  event.preventDefault()
  event.stopImmediatePropagation()
}
</script>

<template>
  <el-autocomplete
    :model-value="value"
    :aria-label="label"
    :placeholder="placeholder"
    :fetch-suggestions="fetchSuggestions"
    :debounce="0"
    autocomplete="off"
    class="metadata-input"
    clearable
    fit-input-width
    @keydown.capture="preventStaleSelection"
    @update:model-value="updateValue"
    @select="emit('select', $event as ImageMetadataSuggestion)"
  >
    <template #default="{ item }">
      <div class="suggestion-label">
        {{ item.label }}
        <template v-if="item.label !== item.value">
          （{{ item.value }}）
        </template>
        <span
          v-if="item.source === 'personal'"
          class="suggestion-source"
        >
          常用
        </span>
      </div>
    </template>
  </el-autocomplete>
  <div
    v-if="selectedLabel"
    class="metadata-help"
  >
    {{ selectedLabel }}（{{ value }}）
  </div>
  <div
    v-if="searchFailed"
    class="metadata-help"
    role="status"
  >
    暂时无法读取候选项，可直接填写，或重新点入输入框再试。
  </div>
</template>

<style scoped>
.metadata-input {
  width: 100%;
}

.suggestion-label {
  padding: 5px 0;
  line-height: 1.5;
  white-space: normal;
  overflow-wrap: anywhere;
}

.suggestion-source {
  margin-left: 6px;
  color: var(--el-text-color-secondary);
  font-size: 12px;
}

.metadata-help {
  width: 100%;
  margin-top: 4px;
  color: var(--el-text-color-secondary);
  font-size: 12px;
  line-height: 1.5;
}
</style>
