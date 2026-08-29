<script setup lang="ts">
import { ref, onMounted } from 'vue'
import { getImageList } from '@/api/images'
import type { PaginationParams } from '@/types/common'
import type { ImageRecord } from '@/types/image'
import type { TableInstance } from 'element-plus'

defineOptions({
  name: 'CompareTable',
})
//加载数据
const tableData = ref<ImageRecord[]>([])
const total = ref(0)
const isLoading = ref(false)
const pagination = ref({
  page: 1,
  pageSize: 4,
})

async function fetchImageList(params: PaginationParams = pagination.value) {
  isLoading.value = true
  try {
    const res = await getImageList(params)
    const items = res.data.data.items
    const list = Array.isArray(items) ? items : []
    const currentTotal = Number(res.data.data.total ?? list.length)

    tableData.value = list
    total.value = Number.isNaN(currentTotal) ? list.length : currentTotal
  } finally {
    isLoading.value = false
  }
}

async function handlePageChange(page: number) {
  pagination.value.page = page
  await fetchImageList()
}
onMounted(async () => {
  await fetchImageList()
})
//传递选择的数据
const emit = defineEmits<{
  rowSelected: [row: ImageRecord | null]
}>()
function handleCurrentChange(currentRow: ImageRecord | null) {
  emit('rowSelected', currentRow)
}

const tableRef = ref<TableInstance>()

function clearCurrentRow() {
  if (!tableRef.value) return
  tableRef.value.setCurrentRow(null)
}

function setCurrentRow(row: ImageRecord | null) {
  if (!tableRef.value) return
  tableRef.value.setCurrentRow(row ?? null)
}

defineExpose({
  clearCurrentRow,
  setCurrentRow,
})
</script>
<template>
  <div>
    <el-table
      ref="tableRef"
      v-loading="isLoading"
      :data="tableData"
      row-key="id"
      style="width: 100%"
      highlight-current-row
      @current-change="handleCurrentChange"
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
        property="name"
        label="拍摄日期"
        width="120"
      >
        <template #default="{ row }">
          {{ row.capture_date }}
        </template>
      </el-table-column>
      <el-table-column
        property="address"
        label="分辨率"
      >
        <template #default="{ row }">
          {{ row.resolution }}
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
</style>
