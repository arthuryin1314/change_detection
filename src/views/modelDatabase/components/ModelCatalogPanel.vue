<script setup lang="ts">
import { shallowRef } from 'vue'
import type { ModelRecord } from '@/types/model'
import { useModelCatalog } from '../useModelCatalog'
import ModelCatalogFilters from './ModelCatalogFilters.vue'
import ModelCatalogTable from './ModelCatalogTable.vue'
import ModelMetadataDialog from './ModelMetadataDialog.vue'
import ModelUploadDialog from './ModelUploadDialog.vue'
import ModelVersionsDialog from './ModelVersionsDialog.vue'
import type { ModelUploadResult } from '@/types/model'

const { items, total, page, pageSize, modelType, canManage, loading, error, refresh, search, filter, changePage } = useModelCatalog()
const editingModel = shallowRef<ModelRecord | null>(null)
const uploadSession = shallowRef<{ model: ModelRecord | null } | null>(null)
const versionsSession = shallowRef<{ id: number; name: string } | null>(null)

function showVersions(model: ModelRecord): void {
  versionsSession.value = { id: model.id, name: model.model_name }
}

function showUploadStatus(result: ModelUploadResult): void {
  uploadSession.value = null
  versionsSession.value = { id: result.model_id, name: '已上传模型' }
}

function startUpload(model: ModelRecord | null): void {
  if (canManage.value) uploadSession.value = { model }
}

async function syncPermission(): Promise<void> {
  canManage.value = false
  editingModel.value = null
  await refresh()
}

function edit(model: ModelRecord): void {
  if (canManage.value) editingModel.value = model
}

async function saved(): Promise<void> {
  editingModel.value = null
  await refresh()
}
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
        管理员可上传模型包、追加版本和编辑目录信息。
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
        @edit="edit"
        @upload="startUpload"
        @versions="showVersions"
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
  <ModelMetadataDialog
    v-if="editingModel !== null"
    :model="editingModel"
    @close="editingModel = null"
    @saved="saved"
  />
  <ModelUploadDialog
    v-if="uploadSession !== null"
    :model="uploadSession.model"
    :can-manage="canManage"
    @close="uploadSession = null"
    @uploaded="refresh"
    @forbidden="syncPermission"
    @status="showUploadStatus"
  />
  <ModelVersionsDialog
    v-if="versionsSession !== null"
    :model-id="versionsSession.id"
    :model-name="versionsSession.name"
    :can-manage="canManage"
    @close="versionsSession = null; refresh()"
    @forbidden="syncPermission"
  />
</template>

<style scoped>
.catalog-panel { border-radius: 10px; }
.catalog-heading { display: flex; justify-content: space-between; align-items: center; }
.catalog-heading h2 { margin: 0; color: #1f2f46; }
.catalog-description { color: #667085; margin-bottom: 0; }
.catalog-list, .catalog-error { margin-top: 20px; }
.catalog-error { color: #b42318; }
.catalog-pagination { justify-content: flex-end; margin-top: 16px; }
.upload-button { margin-top: 16px; }
</style>
