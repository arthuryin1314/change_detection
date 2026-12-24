<script setup lang="ts">
import { Search, UploadFilled } from '@element-plus/icons-vue'
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { isCancel } from 'axios'
import { deleteImage, queryImages } from '@/api/image/catalog'
import { useImageCatalogRefresh } from '@/composables/image/useImageCatalogRefresh'
import { useUsersStore } from '@/stores/users'
import type { ImageRecord } from '@/types/image/catalog'
import { getRequestError, isWriteOutcomeUnconfirmed } from '@/utils/http/apiError'

const props = defineProps<{ refreshKey?: number }>()
const emit = defineEmits<{
  create: []
  edit: [image: ImageRecord]
  preview: [image: ImageRecord]
}>()

const tableData = ref<ImageRecord[]>([])
const totalCount = ref(0)
const imageNumber = computed(() => totalCount.value)
const pageForm = ref({ page: 1, pageSize: 10 })
const searchQuery = ref('')
const activeSearchKeyword = ref('')
let searchTimer: ReturnType<typeof setTimeout> | null = null
let refreshSequence = 0
const users = useUsersStore()
const sessionVersion = users.sessionVersion
let active = true
const isCurrent = () => active && users.sessionVersion === sessionVersion

async function refresh(): Promise<boolean> {
  if (!isCurrent()) return false
  const sequence = ++refreshSequence
  try {
    const page = await queryImages({
      page: pageForm.value.page,
      pageSize: pageForm.value.pageSize,
      ...(activeSearchKeyword.value ? { keyword: activeSearchKeyword.value } : {})
    })
    if (!isCurrent() || sequence !== refreshSequence) return false
    tableData.value = page.items
    totalCount.value = page.total
    return true
  } catch (error) {
    if (isCurrent() && sequence === refreshSequence && !isCancel(error)) console.error(error)
    return false
  }
}

function getFileNameFromPath(path: string | null | undefined = ''): string {
  if (!path) return ''
  const segments = String(path).split(/[/\\]/)
  return segments[segments.length - 1] || ''
}

function searchImage(value: string): void {
  if (searchTimer) clearTimeout(searchTimer)
  searchTimer = setTimeout(async () => {
    activeSearchKeyword.value = String(value || '').trim()
    pageForm.value.page = 1
    await refresh()
  }, 400)
}

async function changePage(page: number): Promise<void> {
  pageForm.value.page = page
  await refresh()
}

function deleteCatalogImage(image: ImageRecord): void {
  ElMessageBox.confirm(`确定删除影像“${image.image_name}”吗？删除后，相关历史记录可能无法预览原图。`, '确认删除操作', {
    type: 'warning',
    confirmButtonText: '确认删除',
    cancelButtonText: '取消操作',
  }).then(async () => {
    if (!isCurrent()) return
    try {
      await deleteImage(image.id)
      if (isCurrent()) ElMessage.success('影像删除成功')
    } catch (error) {
      if (!isCurrent()) return
      const failure = getRequestError(error, '暂时无法删除影像，请先刷新影像列表。')
      if (failure.notified || failure.kind === 'cancelled') return
      if (isWriteOutcomeUnconfirmed(failure)) {
        const reason = failure.kind === 'server' ? `${failure.message}。` : ''
        ElMessage.warning(`${reason}暂时无法确认“${image.image_name}”是否已删除。请先在影像列表按名称搜索并核对。`)
      } else {
        ElMessage.error(failure.message)
      }
    }
  }).catch(() => undefined)
}

useImageCatalogRefresh(refresh)
watch(() => props.refreshKey, () => { void refresh() })
onBeforeUnmount(() => {
  active = false
  if (searchTimer) clearTimeout(searchTimer)
})

</script>

<template>
  <div class="database-page">
    <el-card
      class="toolbar-card"
      shadow="never"
    >
      <div class="toolbar-row">
        <el-input
          v-model="searchQuery"
          class="search-input"
          :prefix-icon="Search"
          placeholder="搜索影像名称"
          @input="searchImage"
        />
        <div class="toolbar-actions">
          <el-button
            type="primary"
            :icon="UploadFilled"
            @click="emit('create')"
          >
            上传影像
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
          <span class="table-title">影像储存仓库</span>
          <el-tag type="info">
            共 {{ imageNumber }} 张影像
          </el-tag>
        </div>
      </template>
      <el-table
        :data="tableData"
        class="asset-table"
        table-layout="fixed"
        style="width: 100%"
      >
        <el-table-column
          prop="image_name"
          label="影像名称"
          align="center"
        />
        <el-table-column
          prop="resolution"
          label="分辨率"
          align="center"
        >
          <template #default="{ row }">
            {{ row.resolution }} m
          </template>
        </el-table-column>
        <el-table-column
          prop="capture_date"
          label="拍摄日期"
          align="center"
        />
        <el-table-column
          prop="satellite"
          label="卫星名称"
          align="center"
        />
        <el-table-column
          prop="image_type"
          label="影像类型"
          align="center"
        />
        <el-table-column
          prop="region_code"
          label="区域代码"
          align="center"
        />
        <el-table-column
          prop="img_path"
          label="影像文件"
          align="center"
        >
          <template #default="{ row }">
            {{ getFileNameFromPath(row.img_path) }}
          </template>
        </el-table-column>
        <el-table-column
          prop="shp_path"
          label="边界文件"
          align="center"
        >
          <template #default="{ row }">
            {{ getFileNameFromPath(row.shp_path) }}
          </template>
        </el-table-column>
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
              @click="emit('preview', row)"
            >
              影像预览
            </el-button>
            <el-button
              size="small"
              type="danger"
              @click="deleteCatalogImage(row)"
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
          :current-page="pageForm.page"
          :page-size="pageForm.pageSize"
          :total="imageNumber"
          @current-change="changePage"
        />
      </div>
    </el-card>
  </div>
</template>

<style scoped>
.database-page {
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
  margin-top: 14px;
}
</style>
