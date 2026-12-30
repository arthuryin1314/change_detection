<script setup lang="ts">
import { computed, onScopeDispose, shallowRef, watch } from 'vue'
import { ElMessage } from 'element-plus'
import { useTaskCenterStore } from '@/stores/taskCenter'
import { useUsersStore } from '@/stores/users'
import { getRequestError, isWriteOutcomeUnconfirmed } from '@/utils/http/apiError'

const { taskId, attemptNo, canCancel } = defineProps<{ taskId: number; attemptNo: number | null; canCancel: boolean }>()
const center = useTaskCenterStore()
const users = useUsersStore()
const confirmedAttempt = shallowRef<number | null>(null)
const submitting = shallowRef(false)
const failure = shallowRef<string | null>(null)
const unavailableAttempt = shallowRef<number | null>(null)
const available = computed(() => canCancel && attemptNo !== null && attemptNo !== unavailableAttempt.value)
const canConfirm = computed(() => available.value && confirmedAttempt.value === attemptNo)
let generation = 0

function reset() {
  generation++
  confirmedAttempt.value = null
  submitting.value = false
  failure.value = null
}

watch([() => users.sessionVersion, () => taskId], () => {
  reset()
  unavailableAttempt.value = null
}, { flush: 'sync' })
onScopeDispose(reset)

async function submit() {
  const attempt = confirmedAttempt.value
  if (attempt === null || submitting.value || failure.value !== null || !canConfirm.value) return
  const current = generation
  submitting.value = true
  try {
    await center.cancelTask(taskId, attempt)
    if (current !== generation) return
    confirmedAttempt.value = null
    unavailableAttempt.value = attempt
    ElMessage.success('已取消排队。')
  } catch (cause) {
    if (current !== generation) return
    const error = getRequestError(cause, '暂时无法取消排队，请核对任务状态后再试。')
    if (error.status === 409) {
      unavailableAttempt.value = attempt
      failure.value = '任务进度已变化，现已无法取消排队。请查看最新进度。已开始的任务需要另行确认停止。'
    } else if (error.status === 404 && error.data?.error_code === 'TASK_NOT_FOUND') {
      unavailableAttempt.value = attempt
      failure.value = '这条任务已不可查看，请核对最新任务列表。'
    } else {
      failure.value = isWriteOutcomeUnconfirmed(error)
        ? '暂时无法确认是否已取消。请查看最新进度后再操作。'
        : error.message
    }
  } finally {
    if (current === generation) submitting.value = false
  }
}

function close() {
  if (!submitting.value) reset()
}
</script>

<template>
  <el-button
    v-if="available"
    class="task-cancel-button"
    size="small"
    plain
    :aria-label="`取消排队，任务编号 ${taskId}`"
    @click="confirmedAttempt = attemptNo"
  >
    取消排队
  </el-button>
  <el-dialog
    v-if="confirmedAttempt !== null"
    :model-value="true"
    title="取消排队"
    width="min(480px, calc(100vw - 24px))"
    append-to-body
    :show-close="!submitting"
    :close-on-click-modal="false"
    :close-on-press-escape="!submitting"
    @update:model-value="close"
  >
    <p>仅取消本项任务（编号 {{ taskId }}）。其他任务仍需要的计算会继续。</p>
    <p
      v-if="failure !== null || !canConfirm && !submitting"
      role="alert"
    >
      {{ failure ?? '任务进度已变化，请查看最新进度。' }}
    </p>
    <template #footer>
      <el-button
        :disabled="submitting"
        @click="close"
      >
        {{ failure !== null || !canConfirm ? '关闭' : '继续排队' }}
      </el-button>
      <el-button
        v-if="failure === null && (canConfirm || submitting)"
        type="danger"
        :loading="submitting"
        :disabled="submitting"
        @click="submit"
      >
        确认取消
      </el-button>
    </template>
  </el-dialog>
</template>
