<script setup lang="ts">
import { ref } from 'vue'
import type { ImageRecord } from '@/types/image/catalog'
import ImageCatalog from './components/ImageCatalog.vue'
import ImageFormDialog from './components/ImageFormDialog.vue'
import ImagePreviewDialog from '@/components/image/ImagePreviewDialog.vue'

defineOptions({
  name: 'DatabasePage'
})

type ImageCatalogRef = {
  refresh: () => Promise<void>
}

const catalogRef = ref<ImageCatalogRef | null>(null)
const formVisible = ref(false)
const previewVisible = ref(false)
const editingImage = ref<ImageRecord | null>(null)
const previewImage = ref<ImageRecord | null>(null)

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
  previewVisible.value = true
}

async function refreshCatalog() {
  await catalogRef.value?.refresh()
}
</script>

<template>
  <ImageCatalog
    ref="catalogRef"
    @create="openCreateDialog"
    @edit="openEditDialog"
    @preview="openPreviewDialog"
  />
  <ImageFormDialog
    v-model="formVisible"
    :image="editingImage"
    @saved="refreshCatalog"
  />
  <ImagePreviewDialog
    v-model="previewVisible"
    :image="previewImage"
  />
</template>
