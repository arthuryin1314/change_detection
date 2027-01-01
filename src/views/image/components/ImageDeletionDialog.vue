<script setup lang="ts">
import { onScopeDispose, shallowRef, watch } from 'vue'
import { ElMessage } from 'element-plus'
import { deleteImage, getImageMutationPreview, readImageMutationConflict } from '@/api/image/catalog'
import { useUsersStore } from '@/stores/users'
import type { ImageMutationPreview, ImageRecord } from '@/types/image/catalog'
import { getRequestError, isWriteOutcomeUnconfirmed } from '@/utils/http/apiError'
import ImageReferences from './ImageReferences.vue'

const props = defineProps<{ image: ImageRecord }>()
const emit = defineEmits<{
  close: []
  refresh: []
  edit: []
  create: []
}>()

const state = shallowRef<
  { status: 'checking' | 'deleting' }
  | { status: 'confirming' | 'referenced'; preview: ImageMutationPreview }
  | { status: 'error'; message: string }
>({ status: 'checking' })
const controller = new AbortController()
const { signal } = controller
const users = useUsersStore()
watch(() => users.sessionVersion, close, { flush: 'sync' })
onScopeDispose(() => controller.abort())

function close(): void {
  controller.abort()
  emit('close')
}

function versionChanged(): void {
  state.value = { status: 'error', message: '这张原图已更新。请关闭窗口，在刷新的影像列表中重新发起删除。' }
  emit('refresh')
}

async function previewDeletion(): Promise<void> {
  const image = props.image
  try {
    const preview = await getImageMutationPreview(image.id, signal)
    if (signal.aborted) return
    if (image.image_version !== preview.image_version) {
      versionChanged()
      return
    }
    state.value = { status: preview.references.length ? 'referenced' : 'confirming', preview }
  } catch (error) {
    const failure = getRequestError(error, '暂时无法核对原图的使用情况，请重新发起删除。')
    if (signal.aborted || failure.notified || failure.kind === 'cancelled') return
    state.value = { status: 'error', message: failure.message }
  }
}

async function confirmDeletion(): Promise<void> {
  if (state.value.status !== 'confirming' || signal.aborted) return
  const { image_id, image_version } = state.value.preview
  state.value = { status: 'deleting' }
  try {
    await deleteImage(image_id, image_version, signal)
    if (signal.aborted) return
    ElMessage.success('影像删除成功')
    close()
  } catch (error) {
    if (signal.aborted) return
    const conflict = readImageMutationConflict(error, image_id)
    if (conflict?.code === 'IMAGE_REFERENCED') {
      state.value = { status: 'referenced', preview: conflict.preview }
      return
    }
    if (conflict?.code === 'IMAGE_VERSION_CHANGED') {
      versionChanged()
      return
    }
    const failure = getRequestError(error, '暂时无法删除影像，请先刷新影像列表。')
    if (failure.notified || failure.kind === 'cancelled') {
      close()
      return
    }
    state.value = { status: 'error', message: isWriteOutcomeUnconfirmed(failure)
      ? `暂时无法确认“${props.image.image_name}”是否已删除。请先在影像列表按名称搜索并核对。`
      : failure.message }
  }
}

void previewDeletion()
</script>

<template>
  <el-dialog
    :model-value="true"
    title="删除影像"
    width="min(600px, 94vw)"
    :show-close="state.status !== 'deleting'"
    :close-on-click-modal="false"
    :close-on-press-escape="state.status !== 'deleting'"
    @update:model-value="close"
  >
    <p
      v-if="state.status === 'checking'"
      role="status"
    >
      正在核对“{{ image.image_name }}”的使用情况。
    </p>
    <p
      v-else-if="state.status === 'deleting'"
      role="status"
    >
      正在删除“{{ image.image_name }}”。
    </p>
    <p v-else-if="state.status === 'confirming'">
      确定删除“{{ image.image_name }}”及其原图文件吗？
    </p>
    <template v-else-if="state.status === 'referenced'">
      <p role="alert">
        “{{ image.image_name }}”的原图仍被以下记录使用，无法删除。全部处理后，请重新发起删除并确认。
      </p>
      <ImageReferences :references="state.preview.references" />
    </template>
    <p
      v-else-if="state.status === 'error'"
      role="alert"
    >
      {{ state.message }}
    </p>
    <template #footer>
      <template v-if="state.status === 'referenced'">
        <el-button @click="emit('edit')">
          编辑资料
        </el-button>
        <el-button @click="emit('create')">
          作为新影像上传
        </el-button>
      </template>
      <el-button
        :disabled="state.status === 'deleting'"
        @click="close"
      >
        关闭
      </el-button>
      <el-button
        v-if="state.status === 'confirming'"
        type="danger"
        @click="confirmDeletion"
      >
        确认删除
      </el-button>
    </template>
  </el-dialog>
</template>
