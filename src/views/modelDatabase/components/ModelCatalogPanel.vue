<script setup lang="ts">
import { Search, UploadFilled } from '@element-plus/icons-vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { onBeforeUnmount, onMounted, reactive, shallowRef } from 'vue'
import { deleteModel, getModelList } from '@/api/model'
import type { ModelRecord } from '@/types/model'

const emit = defineEmits<{
  create: []
  edit: [model: ModelRecord]
}>()

const tableData = shallowRef<ModelRecord[]>([])
const totalCount = shallowRef(0)
const isLoading = shallowRef(false)
const searchQuery = shallowRef('')
const activeSearchKeyword = shallowRef('')
const page = reactive({ page: 1, pageSize: 10 })
let searchTimer: ReturnType<typeof setTimeout> | undefined
let refreshSequence = 0

const modelTypeLabels: Record<string, string> = {
  semantic_segmentation: '地物识别',
  change_detection: '变化检测',
  target_extraction: '目标提取',
}

function formatModelType(row: ModelRecord): string {
  const label = modelTypeLabels[row.model_type]
  return label === undefined ? row.model_type : label
}

function filterModelType(value: string, row: ModelRecord): boolean {
  return row.model_type === value
}

async function refresh(): Promise<void> {
  const sequence = ++refreshSequence
  isLoading.value = true
  try {
    const result = await getModelList({
      page: page.page,
      pageSize: page.pageSize,
      keyword: activeSearchKeyword.value,
    })
    if (sequence !== refreshSequence) return
    tableData.value = result.items
    totalCount.value = result.total
  } catch {
    if (sequence !== refreshSequence) return
  } finally {
    if (sequence === refreshSequence) isLoading.value = false
  }
}

function scheduleSearch(value: string): void {
  if (searchTimer !== undefined) clearTimeout(searchTimer)
  searchTimer = setTimeout(async () => {
    activeSearchKeyword.value = value.trim()
    page.page = 1
    await refresh()
  }, 400)
}

async function changePage(value: number): Promise<void> {
  page.page = value
  await refresh()
}

async function deleteCatalogModel(model: ModelRecord): Promise<void> {
  try {
    await ElMessageBox.confirm(`确认删除模型「${model.model_name}」？`, '提示', {
      type: 'warning',
      confirmButtonText: '确认删除',
      cancelButtonText: '取消',
    })
  } catch {
    return
  }

  try {
    await deleteModel(model.id)
    await refresh()
    ElMessage.success('删除成功')
  } catch {
    return
  }
}

onMounted(refresh)
onBeforeUnmount(() => {
  refreshSequence += 1
  if (searchTimer !== undefined) clearTimeout(searchTimer)
})

defineExpose({ refresh })
</script>

<template>
  <div class="model-database-panel">
    <el-card
      class="toolbar-card"
      shadow="never"
    >
      <div class="toolbar-row">
        <el-input
          v-model="searchQuery"
          class="search-input"
          :prefix-icon="Search"
          placeholder="搜索模型名称"
          clearable
          @input="scheduleSearch"
        />
        <div class="toolbar-actions">
          <el-button
            type="primary"
            :icon="UploadFilled"
            @click="emit('create')"
          >
            上传模型
          </el-button>
        </div>
      </div>
    </el-card>

    <el-card
      shadow="never"
      class="table-card"
    >
      <template #header>
        <div class="table-header">
          <span class="table-title">模型储存仓库</span>
          <el-tag type="info">
            共 {{ totalCount }} 条数据
          </el-tag>
        </div>
      </template>
      <el-table
        :data="tableData"
        :loading="isLoading"
        class="asset-table"
        table-layout="fixed"
        style="width: 100%"
      >
        <el-table-column
          prop="model_name"
          label="模型名称"
          align="center"
        />
        <el-table-column
          prop="model_type"
          label="模型类型"
          align="center"
          :filters="[
            { text: '地物识别', value: 'semantic_segmentation' },
            { text: '变化检测', value: 'change_detection' },
            { text: '目标提取', value: 'target_extraction' },
          ]"
          :filter-method="filterModelType"
        >
          <template #default="{ row }">
            {{ formatModelType(row) }}
          </template>
        </el-table-column>
        <el-table-column
          prop="framework"
          label="模型框架"
          align="center"
        />
        <el-table-column
          prop="weight"
          label="模型权重"
          align="center"
        />
        <el-table-column
          prop="model_file"
          label="模型文件"
          align="center"
        />
        <el-table-column
          prop="description"
          label="模型描述"
          align="center"
          min-width="180"
          show-overflow-tooltip
        />
        <el-table-column
          label="操作"
          align="center"
        >
          <template #default="{ row }">
            <el-button
              size="small"
              @click="emit('edit', row)"
            >
              编辑
            </el-button>
            <el-button
              size="small"
              type="danger"
              @click="deleteCatalogModel(row)"
            >
              删除
            </el-button>
          </template>
        </el-table-column>
      </el-table>
      <div class="pagination-wrap">
        <el-pagination
          background
          layout="prev, pager, next"
          :current-page="page.page"
          :page-size="page.pageSize"
          :total="totalCount"
          @current-change="changePage"
        />
      </div>
    </el-card>
  </div>
</template>

<style scoped>
.model-database-panel {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.toolbar-card,
.table-card {
  border-radius: 10px;
}

.toolbar-row {
  display: flex;
  gap: 12px;
  align-items: center;
}

.search-input {
  max-width: 520px;
}

.toolbar-actions {
  margin-left: auto;
}

.table-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
}

.table-title {
  font-size: 22px;
  color: #1f2f46;
  font-weight: 700;
}

.table-header :deep(.el-tag) {
  font-size: 15px;
  line-height: 1;
  padding: 10px 14px;
  border-radius: 8px;
}

.table-header :deep(.el-tag__content) {
  font-size: 15px;
  line-height: 1;
}

.pagination-wrap {
  display: flex;
  justify-content: flex-end;
  align-items: center;
  margin-top: 14px;
}
</style>
