<script setup lang="ts">
import { onBeforeUnmount, reactive, ref, shallowRef } from 'vue'
import { queryImages } from '@/api/image/catalog'
import { useImageCatalogRefresh } from '@/composables/image/useImageCatalogRefresh'
import { useImageCatalogStore } from '@/stores/imageCatalog'
import type { ImageQuery, ImageRecord } from '@/types/image/catalog'
import { formatImageResolution } from '@/utils/image/resolution'

defineOptions({
  name: 'ImageSelectionTable',
})

const props = defineProps<{
  selectedImageId: number | null
}>()

const emit = defineEmits<{
  select: [image: ImageRecord]
}>()
const catalog = useImageCatalogStore()

const tableData = ref<ImageRecord[]>([])
const total = shallowRef(0)
const isLoading = shallowRef(false)
const pagination = reactive({
  page: 1,
  pageSize: 4,
})
let requestSeq = 0

async function fetchImageList(params: ImageQuery): Promise<boolean> {
  const currentRequestSeq = ++requestSeq
  isLoading.value = true
  try {
    const page = await queryImages(params)
    if (currentRequestSeq !== requestSeq) return false
    tableData.value = page.items
    total.value = page.total
    return true
  } catch {
    // request 层已展示 API 错误。
    if (currentRequestSeq === requestSeq) tableData.value = []
    return false
  } finally {
    if (currentRequestSeq === requestSeq) isLoading.value = false
  }
}

async function handlePageChange(page: number): Promise<void> {
  pagination.page = page
  await fetchImageList({ ...pagination })
}

function handleRowClick(row: ImageRecord): void {
  if (isLoading.value || catalog.changes.get(row.id)?.kind === 'deleted') return
  emit('select', row)
}

function rowClassName(data: { row: ImageRecord; rowIndex: number }): string {
  return data.row.id === props.selectedImageId ? 'image-row-selected' : ''
}

useImageCatalogRefresh(() => fetchImageList({ ...pagination }))

onBeforeUnmount(() => {
  requestSeq += 1
})
</script>

<template>
  <div>
    <el-table
      v-loading="isLoading"
      :data="tableData"
      row-key="id"
      style="width: 100%"
      :row-class-name="rowClassName"
      @row-click="handleRowClick"
    >
      <el-table-column
        label="影像名称"
        width="120"
      >
        <template #default="{ row }">
          {{ row.image_name }}
        </template>
      </el-table-column>
      <el-table-column
        property="capture_date"
        label="拍摄日期"
        width="120"
      >
        <template #default="{ row }">
          {{ row.capture_date }}
        </template>
      </el-table-column>
      <el-table-column
        label="分辨率"
        min-width="132"
      >
        <template #default="{ row }">
          {{ formatImageResolution(row) }}
        </template>
      </el-table-column>
    </el-table>
    <div class="pagination-wrap">
      <el-pagination
        size="small"
        background
        layout="prev, pager, next"
        :total="total"
        :current-page="pagination.page"
        :page-size="pagination.pageSize"
        @current-change="handlePageChange"
      />
    </div>
  </div>
</template>

<style scoped>
.pagination-wrap {
  display: flex;
  justify-content: flex-end;
  margin-top: 12px;
}

:deep(.el-table__body tr.image-row-selected > td.el-table__cell) {
  background-color: var(--el-table-current-row-bg-color) !important;
}
</style>
