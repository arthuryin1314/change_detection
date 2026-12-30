<script setup lang="ts">
import { onActivated, onDeactivated, shallowRef, watch } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { isAxiosError } from 'axios'
import { deleteModel, updateModel } from '@/api/model/catalog'
import { useNotificationStore } from '@/stores/notification'
import { getRequestError, isWriteOutcomeUnconfirmed } from '@/utils/http/apiError'
import type { ModelDeletionConflict, ModelDeletionVersionReferences, ModelMetadataUpdate, ModelRecord, ModelUploadResult } from '@/types/model/catalog'
import { useModelCatalog } from '../modelCatalog'
import ModelCatalogFilters from './ModelCatalogFilters.vue'
import ModelCatalogTable from './ModelCatalogTable.vue'
import ModelDeletionReferencesDialog from './ModelDeletionReferencesDialog.vue'
import ModelMetadataDialog from './ModelMetadataDialog.vue'
import ModelUploadDialog from './ModelUploadDialog.vue'
import ModelVersionsDialog from './ModelVersionsDialog.vue'

const { messageVersion } = defineProps<{ messageVersion: { modelId: number; versionId: number } | null }>()
const emit = defineEmits<{ messageVersionOpened: [] }>()
const { items, total, page, pageSize, modelType, canManage, loading, error, refresh, search, filter, changePage } = useModelCatalog()
const notifications = useNotificationStore()
const editingModel = shallowRef<ModelRecord | null>(null)
const savingMetadata = shallowRef(false)
const uploadSession = shallowRef<{ model: ModelRecord | null } | null>(null)
const versionsSession = shallowRef<{ id: number; name: string; initialVersionId?: number } | null>(null)
const deletingId = shallowRef<number | null>(null)
const deleteError = shallowRef<string | null>(null)
const deleteConflict = shallowRef<{
  modelName: string
  message: string
  versions: ModelDeletionVersionReferences[]
} | null>(null)

const latestValidationId = () => notifications.reminders.filter(item => item.operation_type === 'model_validation').at(-1)?.id ?? 0
let seenValidationId = latestValidationId()
const visible = shallowRef(true)
let waitingForRefresh = false

function refreshWhenReady(): void {
  if (!visible.value || !waitingForRefresh || loading.value) return
  waitingForRefresh = false
  void refresh()
}

watch(latestValidationId, id => {
  if (id <= seenValidationId) return
  seenValidationId = id
  waitingForRefresh = true
  refreshWhenReady()
})
watch(loading, refreshWhenReady)

watch(() => messageVersion, (target, previous) => {
  if (target === null) return
  versionsSession.value = {
    id: target.modelId,
    name: items.value.find(item => item.id === target.modelId)?.model_name ?? '',
    initialVersionId: target.versionId,
  }
  emit('messageVersionOpened')
  if (previous !== undefined) {
    waitingForRefresh = true
    refreshWhenReady()
  }
}, { immediate: true })

async function remove(model: ModelRecord): Promise<void> {
  if (!canManage.value || deletingId.value !== null) return
  deletingId.value = model.id
  deleteError.value = null
  deleteConflict.value = null
  try {
    try {
      await ElMessageBox.confirm(
        `确定永久删除“${model.model_name}”及其全部版本、构建记录和上传文件吗？删除后无法恢复。处理中或被历史结果引用的模型无法删除。`,
        '删除模型',
        { type: 'warning', confirmButtonText: '确认删除', cancelButtonText: '取消', confirmButtonClass: 'el-button--danger' },
      )
    } catch (action) {
      if (action === 'cancel' || action === 'close') return
      throw action
    }
    const result = await deleteModel(model.id)
    if (result.cleanup_pending) {
      ElMessage.warning('模型已从模型库删除，无需重复删除。部分文件未能清理，请联系开发人员。')
    } else {
      ElMessage.success('模型及全部版本已删除')
    }
    if (items.value.length === 1 && page.value > 1) page.value -= 1
    await refresh()
  } catch (cause) {
    const failure = getRequestError(cause, '暂时无法删除模型，请稍后再试。')
    const message = failure.message
    const response = isAxiosError<{ data?: ModelDeletionConflict } | null>(cause) ? cause.response : undefined
    const conflict = response?.data?.data
    if (response?.status === 409 && conflict?.error_code === 'MODEL_DELETE_REFERENCED' && canManage.value) {
      deleteConflict.value = { modelName: model.model_name, message, versions: conflict.versions }
      return
    }
    if (failure.notified || failure.kind === 'cancelled') return
    const reason = failure.kind === 'server' ? `${message}。` : ''
    deleteError.value = isWriteOutcomeUnconfirmed(failure)
      ? `${reason}暂时无法确认“${model.model_name}”是否已删除。请先在模型仓库按名称搜索并核对。`
      : message
    if (response?.status === 403) {
      await syncPermission()
    }
  } finally {
    deletingId.value = null
  }
}

function showVersions(model: ModelRecord): void {
  versionsSession.value = { id: model.id, name: model.model_name }
}

function showUploadStatus(result: ModelUploadResult, modelName: string): void {
  uploadSession.value = null
  versionsSession.value = { id: result.model_id, name: modelName, initialVersionId: result.version_id }
}

function startUpload(model: ModelRecord | null): void {
  if (canManage.value) uploadSession.value = { model }
}

async function syncPermission(): Promise<void> {
  canManage.value = false
  editingModel.value = null
  deleteConflict.value = null
  await refresh()
}

function edit(model: ModelRecord): void {
  if (canManage.value && !savingMetadata.value && !loading.value) editingModel.value = model
}

async function saveMetadata(id: number, metadata: ModelMetadataUpdate): Promise<void> {
  savingMetadata.value = true
  try {
    await updateModel(id, metadata)
    await refresh()
  } finally {
    savingMetadata.value = false
  }
}

onActivated(() => { visible.value = true; refreshWhenReady() })
onDeactivated(() => {
  visible.value = false
  editingModel.value = null
})
</script>

<template>
  <el-card
    shadow="never"
    class="catalog-panel"
  >
    <template #header>
      <div class="catalog-heading">
        <h2>系统模型库</h2><el-tag type="info">
          共 {{ total }} 个模型
        </el-tag>
      </div>
      <p class="catalog-description">
        查看地物识别和变化检测模型的版本、输入要求与运行状态。
      </p>
      <p
        v-if="canManage"
        class="catalog-description"
      >
        管理员可上传模型包、追加版本、编辑目录信息、启用、切换、停用、恢复版本和删除模型。
      </p>
    </template>
    <ModelCatalogFilters
      :model-type="modelType"
      @search="search"
      @filter="filter"
    />
    <el-button
      v-if="canManage"
      type="primary"
      class="upload-button"
      @click="startUpload(null)"
    >
      上传模型
    </el-button>
    <p
      v-if="deleteError !== null"
      role="alert"
      class="catalog-error"
    >
      {{ deleteError }}
    </p>
    <p
      v-if="savingMetadata && editingModel === null"
      role="status"
    >
      正在保存目录信息并更新模型列表…
    </p>
    <div
      v-if="error !== null"
      role="alert"
      class="catalog-error"
    >
      {{ error }} <el-button @click="refresh">
        重试
      </el-button>
    </div>
    <div
      v-else
      v-loading="loading"
      class="catalog-list"
    >
      <ModelCatalogTable
        :items="items"
        :can-manage="canManage"
        :deleting-id="deletingId"
        :edit-disabled="savingMetadata || loading"
        @edit="edit"
        @upload="startUpload"
        @versions="showVersions"
        @delete="remove"
      />
    </div>
    <el-pagination
      class="catalog-pagination"
      background
      layout="prev, pager, next"
      :current-page="page"
      :page-size="pageSize"
      :total="total"
      @current-change="changePage"
    />
  </el-card>
  <ModelDeletionReferencesDialog
    v-if="canManage && deleteConflict !== null"
    :model-name="deleteConflict.modelName"
    :message="deleteConflict.message"
    :versions="deleteConflict.versions"
    @close="deleteConflict = null"
  />
  <ModelMetadataDialog
    v-if="editingModel !== null"
    :key="editingModel.id"
    :model="editingModel"
    :save-metadata="saveMetadata"
    @close="editingModel = null"
  />
  <ModelUploadDialog
    v-if="uploadSession !== null"
    :model="uploadSession.model"
    :can-manage="canManage"
    :visible="visible"
    @close="uploadSession = null"
    @uploaded="refresh"
    @forbidden="syncPermission"
    @status="showUploadStatus"
  />
  <ModelVersionsDialog
    v-if="versionsSession !== null"
    :key="`${versionsSession.id}:${versionsSession.initialVersionId ?? ''}`"
    :model-id="versionsSession.id"
    :model-name="versionsSession.name"
    :initial-version-id="versionsSession.initialVersionId"
    :can-manage="canManage"
    @close="versionsSession = null; refresh()"
    @forbidden="syncPermission"
    @changed="refresh"
  />
</template>

<style scoped>
.catalog-panel {
  border-radius: 10px;
}

.catalog-heading {
  display: flex;
  justify-content: space-between;
  align-items: center;
}

.catalog-heading h2 {
  margin: 0;
  color: #1f2f46;
}

.catalog-description {
  color: #667085;
  margin-bottom: 0;
}

.catalog-list, .catalog-error {
  margin-top: 20px;
}

.catalog-error {
  color: #b42318;
}

.catalog-pagination {
  justify-content: flex-end;
  margin-top: 16px;
}

.upload-button {
  margin-top: 16px;
}
</style>
