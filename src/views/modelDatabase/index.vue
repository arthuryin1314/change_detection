<script setup lang="ts">
import { shallowRef, useTemplateRef } from 'vue'
import type { ModelRecord } from '@/types/model'
import ModelAssetEditorDialog from './components/ModelAssetEditorDialog.vue'
import ModelCatalogPanel from './components/ModelCatalogPanel.vue'

defineOptions({
  name: 'ModelDatabasePage',
})

type ModelCatalogPanelExposed = {
  refresh: () => Promise<void>
}

const catalogRef = useTemplateRef<ModelCatalogPanelExposed>('catalog')
const editorVisible = shallowRef(false)
const editingModel = shallowRef<ModelRecord | null>(null)

function openCreateDialog(): void {
  editingModel.value = null
  editorVisible.value = true
}

function openEditDialog(model: ModelRecord): void {
  editingModel.value = model
  editorVisible.value = true
}

async function refreshCatalog(): Promise<void> {
  await catalogRef.value!.refresh()
}
</script>

<template>
  <ModelCatalogPanel
    ref="catalog"
    @create="openCreateDialog"
    @edit="openEditDialog"
  />
  <ModelAssetEditorDialog
    v-model="editorVisible"
    :model="editingModel"
    @saved="refreshCatalog"
  />
</template>
