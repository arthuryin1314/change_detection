<script setup lang="ts">
import { Search, UploadFilled } from '@element-plus/icons-vue'
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { isCancel } from 'axios'
import { deleteImage, queryImages } from '@/api/image/catalog'
import { useImageCatalogRefresh } from '@/composables/image/useImageCatalogRefresh'
import { imageCatalogFirstPage, useImageCatalogStore } from '@/stores/imageCatalog'
import { useUsersStore } from '@/stores/users'
import type { ImageRecord } from '@/types/image/catalog'
import { getRequestError, isWriteOutcomeUnconfirmed } from '@/utils/http/apiError'
import { formatImageResolution } from '@/utils/image/resolution'

const props = defineProps<{ refreshKey?: number }>()
const emit = defineEmits<{
  create: []
  edit: [image: ImageRecord]
  preview: [image: ImageRecord]
}>()

const tableData = ref<ImageRecord[]>([])
const imageNumber = ref<number>()
const pageForm = ref({ ...imageCatalogFirstPage })
const searchQuery = ref('')
const activeSearchKeyword = ref('')
const keywordLimit = 100
const keywordTooLong = computed(() => [...searchQuery.value.trim()].length > keywordLimit)
const loading = ref(true)
const loadFailed = ref(false)
const emptyText = computed(() => {
  if (loading.value || loadFailed.value || imageNumber.value === undefined) return ''
  return activeSearchKeyword.value ? '没有匹配的影像，可以修改或清空搜索词' : '暂无影像'
})
let searchTimer: ReturnType<typeof setTimeout> | null = null
let refreshSequence = 0
const users = useUsersStore()
const catalog = useImageCatalogStore()
const sessionVersion = users.sessionVersion
let active = true
const isCurrent = () => active && users.sessionVersion === sessionVersion

async function refresh(): Promise<boolean> {
  if (!isCurrent()) return false
  const sequence = ++refreshSequence
  loading.value = true
  loadFailed.value = false
  try {
    const firstPage = sequence === 1 ? catalog.takeFirstPage(sessionVersion) : undefined
    const page = await (firstPage ?? queryImages({
      page: pageForm.value.page,
      pageSize: pageForm.value.pageSize,
      ...(activeSearchKeyword.value ? { keyword: activeSearchKeyword.value } : {})
    }))
    if (!isCurrent() || sequence !== refreshSequence) return false
    tableData.value = page.items
    imageNumber.value = page.total
    return true
  } catch (error) {
    if (isCurrent() && sequence === refreshSequence && !isCancel(error)) loadFailed.value = true
    return false
  } finally {
    if (isCurrent() && sequence === refreshSequence) loading.value = false
  }
}

function getFileNameFromPath(path: string | null | undefined = ''): string {
  if (!path) return ''
  const segments = String(path).split(/[/\\]/)
  return segments[segments.length - 1] || ''
}

function searchImage(value: string): void {
  if (searchTimer) clearTimeout(searchTimer)
  searchTimer = null
  const keyword = value.trim()
  if ([...keyword].length > keywordLimit) return
  searchTimer = setTimeout(() => {
    searchTimer = null
    if (!isCurrent() || (loading.value && keyword === activeSearchKeyword.value && pageForm.value.page === 1)) return
    activeSearchKeyword.value = keyword
    pageForm.value.page = 1
    void refresh()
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
          aria-label="搜索影像名称"
          aria-describedby="image-search-help"
          :aria-invalid="keywordTooLong"
          placeholder="搜索影像名称"
          clearable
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
          <slot name="recovery-action" />
        </div>
      </div>
      <p
        id="image-search-help"
        class="search-help"
      >
        搜索影像名称，最多 {{ keywordLimit }} 个字符，例如“南通湿地”。清空可查看全部影像。
      </p>
      <p
        v-if="keywordTooLong"
        role="alert"
        class="search-error"
      >
        请将搜索词缩短到 {{ keywordLimit }} 个字符以内，当前仍显示上次查询结果。
      </p>
      <slot name="recovery-list" />
    </el-card>

    <el-card
      shadow="never"
      class="table-card"
    >
      <template #header>
        <div class="table-header">
          <span class="table-title">影像储存仓库</span>
          <el-tag
            v-if="imageNumber !== undefined"
            type="info"
          >
            共 {{ imageNumber }} 张影像
          </el-tag>
        </div>
      </template>
      <p
        v-if="loading"
        role="status"
        class="search-help"
      >
        正在查询影像…
      </p>
      <el-button
        v-if="loadFailed"
        link
        @click="refresh"
      >
        重试查询影像
      </el-button>
      <el-table
        :data="tableData"
        class="asset-table"
        table-layout="fixed"
        style="width: 100%"
        :empty-text="emptyText"
      >
        <el-table-column
          prop="image_name"
          label="影像名称"
          align="center"
        />
        <el-table-column
          label="分辨率"
          min-width="130"
          align="center"
        >
          <template #default="{ row }">
            {{ formatImageResolution(row) }}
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
          label="区域"
          align="center"
        >
          <template #default="{ row }">
            {{ row.region_name ? `${row.region_name}（${row.region_code}）` : row.region_code }}
          </template>
        </el-table-column>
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
          :total="imageNumber ?? 0"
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
