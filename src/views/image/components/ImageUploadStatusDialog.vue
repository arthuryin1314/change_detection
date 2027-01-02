<script setup lang="ts">
import { computed, onMounted, onScopeDispose, shallowRef } from 'vue'
import { checkLinkedImageUpload } from '@/api/image/uploads'
import type { ImageUploadSession } from '@/types/image/uploads'
import { getRequestError, isWriteOutcomeUnconfirmed } from '@/utils/http/apiError'

const { uploadId } = defineProps<{ uploadId: string }>()
const emit = defineEmits<{ close: [] }>()

const controller = new AbortController()
onScopeDispose(() => controller.abort())

const status = shallowRef<ImageUploadSession['status'] | null>(null)
const pending = shallowRef<'check' | 'cancel' | null>(null)
const error = shallowRef('')
const confirming = shallowRef(false)
const canCancel = computed(() => status.value === 'uploading' || status.value === 'paused' || status.value === 'awaiting_confirmation')

const statusMessages: Record<ImageUploadSession['status'], string> = {
  uploading: '上传尚未完成。',
  paused: '上传已暂停。',
  awaiting_confirmation: '分片已收齐，等待确认保存。',
  processing: '服务器已接手，正在保存影像。请稍后查看状态。',
  saved: '本次上传已保存。',
  cancelled: '本次上传已取消。',
  expired: '本次上传已过期。',
}

async function run(action: 'check' | 'cancel') {
  if (pending.value !== null || (action === 'cancel' && !canCancel.value)) return
  pending.value = action
  confirming.value = false
  status.value = null
  error.value = ''
  try {
    status.value = await checkLinkedImageUpload(uploadId, action, controller.signal)
  } catch (cause) {
    if (controller.signal.aborted) return
    const failure = getRequestError(cause, '暂时无法核对上传状态，请稍后再试。', 'upload')
    if (failure.notified || failure.kind === 'cancelled') return
    error.value = failure.status === 404 || failure.status === 403
      ? '当前账号无法查看这次上传，或记录已不可用。'
      : action === 'cancel' && isWriteOutcomeUnconfirmed(failure)
        ? '暂时无法确认是否已取消，请先查看上传状态。'
        : failure.message
  } finally {
    if (!controller.signal.aborted) pending.value = null
  }
}

onMounted(() => { void run('check') })
</script>

<template>
  <el-dialog
    :model-value="true"
    title="影像上传状态"
    width="min(510px, 92vw)"
    :show-close="pending !== 'cancel'"
    :close-on-press-escape="pending !== 'cancel'"
    :close-on-click-modal="false"
    @update:model-value="emit('close')"
  >
    <p>上传编号末 8 位 {{ uploadId.slice(-8) }}</p>
    <p role="status">
      <template v-if="pending">
        {{ pending === 'cancel' ? '正在取消上传…' : '正在查询本次上传状态…' }}
      </template>
      <template v-else-if="status">
        {{ statusMessages[status] }}
      </template>
    </p>
    <p
      v-if="error"
      role="alert"
    >
      {{ error }}
    </p>
    <p v-if="confirming">
      取消后，服务器已收到的分片会被清理。确定取消本次上传？
    </p>
    <p v-else-if="canCancel">
      此浏览器没有本次上传的草稿。如需继续，请回到保存草稿的浏览器操作。
    </p>
    <template #footer>
      <el-button
        v-if="confirming"
        @click="confirming = false"
      >
        保留上传
      </el-button>
      <el-button
        v-else
        :disabled="pending === 'cancel'"
        @click="emit('close')"
      >
        关闭
      </el-button>
      <el-button
        :disabled="pending !== null || confirming"
        @click="run('check')"
      >
        查看上传状态
      </el-button>
      <el-button
        v-if="confirming"
        type="danger"
        @click="run('cancel')"
      >
        确认取消上传
      </el-button>
      <el-button
        v-else-if="canCancel"
        type="danger"
        @click="confirming = true"
      >
        取消本次上传
      </el-button>
    </template>
  </el-dialog>
</template>
