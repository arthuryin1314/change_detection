<script setup lang="ts">
import { onActivated, onMounted, onScopeDispose, ref, shallowRef, watch } from 'vue'
import { useRoute } from 'vue-router'
import { useUsersStore } from '@/stores/users'
import type { ImageRecord } from '@/types/image/catalog'
import type { ImageUploadDraft } from '@/types/image/uploads'
import { isImageUploadId } from '@/utils/image/uploadId'
import ImageCatalog from './components/ImageCatalog.vue'
import ImageFormDialog from './components/ImageFormDialog.vue'
import ImageUploadStatusDialog from './components/ImageUploadStatusDialog.vue'
import ImagePreviewDialog from '@/components/image/ImagePreviewDialog.vue'
import { listImageUploadDrafts } from './imageUploadDrafts'
import { useImageCatalogPreview } from './useImageCatalogPreview'

defineOptions({
  name: 'DatabasePage'
})

const formVisible = ref(false)
const editingImage = ref<ImageRecord | null>(null)
const {
  image: previewImage, visible: previewVisible, loading: previewLoading, error: previewError,
  open: openPreviewDialog, close: closePreview,
} = useImageCatalogPreview()
const refreshKey = ref(0)
const users = useUsersStore()
const route = useRoute()
const recoveringUpload = shallowRef<ImageUploadDraft | null>(null)
const linkedUploadId = shallowRef<string | null>(null)
const uploadDrafts = shallowRef<ImageUploadDraft[]>([])
const showUploadDrafts = shallowRef(false)
const storageEvents = typeof window === 'undefined' ? undefined : window

function refreshUploadDrafts(): void {
  const owner = users.userInfo?.id
  uploadDrafts.value = users.token && owner !== undefined ? listImageUploadDrafts(owner) : []
  if (uploadDrafts.value.length === 0) showUploadDrafts.value = false
}

function openCreateDialog() {
  editingImage.value = null
  recoveringUpload.value = null
  formVisible.value = true
}

function openEditDialog(image: ImageRecord) {
  editingImage.value = image
  recoveringUpload.value = null
  formVisible.value = true
}

function openUploadRecovery(draft: ImageUploadDraft): void {
  editingImage.value = null
  recoveringUpload.value = draft
  showUploadDrafts.value = false
  formVisible.value = true
}

watch(() => users.sessionVersion, () => {
  formVisible.value = false
  recoveringUpload.value = null
  linkedUploadId.value = null
  showUploadDrafts.value = false
}, { flush: 'sync' })
watch(() => users.userInfo?.id, refreshUploadDrafts, { immediate: true })
watch([() => route.name, () => route.query.uploadId], ([name, id]) => {
  linkedUploadId.value = null
  if (name !== 'Database' || !isImageUploadId(id) || !users.token) return
  const draft = uploadDrafts.value.find(item => item.upload.uploadId === id)
  if (draft !== undefined) openUploadRecovery(draft)
  else {
    formVisible.value = false
    recoveringUpload.value = null
    linkedUploadId.value = id
  }
}, { immediate: true })
onMounted(() => storageEvents?.addEventListener('storage', refreshUploadDrafts))
onActivated(refreshUploadDrafts)
onScopeDispose(() => storageEvents?.removeEventListener('storage', refreshUploadDrafts))
</script>

<template>
  <ImageCatalog
    :refresh-key="refreshKey"
    @create="openCreateDialog"
    @edit="openEditDialog"
    @preview="openPreviewDialog"
  >
    <template #recovery-action>
      <el-button
        v-if="uploadDrafts.length > 0"
        :aria-expanded="showUploadDrafts"
        aria-controls="image-upload-drafts"
        @click="showUploadDrafts = !showUploadDrafts"
      >
        找回上传
      </el-button>
    </template>
    <template #recovery-list>
      <ul
        v-if="uploadDrafts.length > 0"
        v-show="showUploadDrafts"
        id="image-upload-drafts"
        aria-label="本机影像上传记录"
        class="upload-drafts"
      >
        <li
          v-for="draft in uploadDrafts"
          :key="draft.upload.uploadId"
        >
          <el-button
            link
            type="primary"
            class="upload-draft"
            @click="openUploadRecovery(draft)"
          >
            {{ draft.metadata.imageName }} · {{ draft.upload.fileName }} ·
            {{ draft.upload.purpose === 'replace' ? `替换影像 ${draft.upload.targetImageId}` : '新增影像' }} · {{ draft.upload.uploadId.slice(-8) }}
          </el-button>
        </li>
      </ul>
    </template>
  </ImageCatalog>
  <ImageFormDialog
    v-model="formVisible"
    :image="editingImage"
    :upload-draft="recoveringUpload"
    @closed-after-uncertain-save="refreshKey++"
    @refresh-catalog="refreshKey++"
    @upload-drafts-changed="refreshUploadDrafts"
  />
  <ImageUploadStatusDialog
    v-if="linkedUploadId !== null"
    :key="linkedUploadId"
    :upload-id="linkedUploadId"
    @close="linkedUploadId = null"
  />
  <ImagePreviewDialog
    :model-value="previewVisible"
    :image="previewImage"
    :loading="previewLoading"
    :error="previewError"
    @update:model-value="closePreview"
  />
</template>

<style scoped>
.upload-drafts {
  list-style: none;
  margin: 8px 0 0;
  padding: 0;
}

.upload-draft {
  height: auto;
  max-width: 100%;
  padding: 6px 0;
  text-align: start;
  white-space: normal;
  overflow-wrap: anywhere;
}
</style>
