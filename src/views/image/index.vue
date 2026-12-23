<script setup lang="ts">
import { onDeactivated, ref } from 'vue'
import type { ImageRecord } from '@/types/image/catalog'
import ImageCatalog from './components/ImageCatalog.vue'
import ImageFormDialog from './components/ImageFormDialog.vue'
import ImagePreviewDialog from '@/components/image/ImagePreviewDialog.vue'

defineOptions({
  name: 'DatabasePage'
})

const formVisible = ref(false)
const editingImage = ref<ImageRecord | null>(null)
const previewImage = ref<ImageRecord | null>(null)
const refreshKey = ref(0)

function openCreateDialog() {
  editingImage.value = null
  formVisible.value = true
}

function openEditDialog(image: ImageRecord) {
  editingImage.value = image
  formVisible.value = true
}

function openPreviewDialog(image: ImageRecord) {
  previewImage.value = image
}

function updatePreviewVisibility(visible: boolean): void {
  if (!visible) previewImage.value = null
}

onDeactivated(() => { previewImage.value = null })
</script>

<template>
  <ImageCatalog
    :refresh-key="refreshKey"
    @create="openCreateDialog"
    @edit="openEditDialog"
    @preview="openPreviewDialog"
  />
  <ImageFormDialog
    v-model="formVisible"
    :image="editingImage"
    @closed-after-uncertain-save="refreshKey++"
  />
  <ImagePreviewDialog
    :model-value="previewImage !== null"
    :image="previewImage"
    @update:model-value="updatePreviewVisibility"
  />
</template>
