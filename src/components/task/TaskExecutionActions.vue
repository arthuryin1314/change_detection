<script setup lang="ts">
import { computed, onScopeDispose, shallowRef, watch } from 'vue'
import { ElMessage } from 'element-plus'
import { useTaskCenterStore } from '@/stores/taskCenter'
import { useUsersStore } from '@/stores/users'
import type { TaskKind } from '@/types/task/center'
import { getRequestError, isWriteOutcomeUnconfirmed } from '@/utils/http/apiError'

const { taskId, attemptNo, canCancel, canStop, kind } = defineProps<{
  taskId: number
  attemptNo: number | null
  canCancel: boolean
  canStop: boolean
  kind: TaskKind
}>()

const center = useTaskCenterStore()
const users = useUsersStore()
type Action = 'cancel' | 'stop'
interface TaskAction { kind: Action; attempt: number }

const labels = {
  cancel: {
    title: '取消排队', proceed: '继续排队', confirm: '确认取消',
    failure: '暂时无法取消排队，请核对任务状态后再试。',
    conflict: '任务进度已变化，现已无法取消排队。请查看最新进度。已开始的任务需要另行确认停止。',
    unconfirmed: '暂时无法确认是否已取消。请查看最新进度后再操作。',
  },
  stop: {
    title: '停止任务', proceed: '继续执行', confirm: '确认停止',
    failure: '暂时无法停止任务，请查看最新进度后再试。',
    conflict: '任务进度已变化，请查看最新状态后再操作。',
    unconfirmed: '暂时无法确认是否已收到停止请求。请查看最新进度后再操作。',
  },
}
const confirmation = shallowRef<TaskAction | null>(null)
const unavailable = shallowRef<TaskAction | null>(null)
const checking = shallowRef(false)
const stopChecked = shallowRef(false)
const submitting = shallowRef(false)
const error = shallowRef<string | null>(null)
const checkedTask = computed(() => stopChecked.value ? center.task(taskId) : undefined)
const available = computed<TaskAction | null>(() => {
  const action = canCancel ? 'cancel' : canStop ? 'stop' : null
  if (attemptNo === null || action === null || (unavailable.value?.attempt === attemptNo && unavailable.value.kind === action)) return null
  return { kind: action, attempt: attemptNo }
})
const canConfirm = computed(() => confirmation.value !== null && confirmation.value.attempt === available.value?.attempt
  && confirmation.value.kind === available.value.kind
  && (confirmation.value.kind === 'cancel' || checkedTask.value?.kind === kind && checkedTask.value.can_stop === true
    && checkedTask.value.current_attempt_no === confirmation.value.attempt))
const affectedStages = computed(() => {
  if (kind === 'identification') return '影像分类及后续成果保存'
  if (kind === 'binary_change') return '变化检测及后续成果保存'
  const periods = checkedTask.value?.periods
  const stages = ['变化面积统计', '制图']
  if (periods?.after.status !== 'SUCCEEDED') stages.unshift('后期影像分类')
  if (periods?.before.status !== 'SUCCEEDED') stages.unshift('前期影像分类')
  return stages.join('、')
})
const retainedPeriods = computed(() => {
  const periods = checkedTask.value?.periods
  const saved = []
  if (periods?.before.status === 'SUCCEEDED') saved.push('前期影像')
  if (periods?.after.status === 'SUCCEEDED') saved.push('后期影像')
  return saved.join('和')
})

let generation = 0
let lookup: AbortController | undefined

function reset() {
  generation++
  lookup?.abort()
  lookup = undefined
  confirmation.value = null
  checking.value = false
  stopChecked.value = false
  submitting.value = false
  error.value = null
}

watch([() => users.sessionVersion, () => taskId], () => {
  reset()
  unavailable.value = null
}, { flush: 'sync' })
onScopeDispose(reset)

function open() {
  if (available.value === null || confirmation.value !== null) return
  confirmation.value = available.value
  if (available.value.kind === 'stop') void checkStop()
}

async function checkStop() {
  lookup = new AbortController()
  const { signal } = lookup
  checking.value = true
  try {
    if (await center.loadDetail(taskId, signal) !== null && !signal.aborted) stopChecked.value = true
  } catch (cause) {
    if (signal.aborted) return
    const failure = getRequestError(cause, '暂时无法核对最新进度，请稍后重新打开停止确认。')
    error.value = failure.message
  } finally {
    if (!signal.aborted) {
      lookup = undefined
      checking.value = false
    }
  }
}

async function submit() {
  const action = confirmation.value
  if (action === null || !canConfirm.value || submitting.value || error.value !== null) return
  const current = generation
  submitting.value = true
  try {
    if (action.kind === 'cancel') await center.cancelTask(taskId, action.attempt)
    else await center.stopTask(taskId, action.attempt)
    if (current !== generation) return
    unavailable.value = action
    confirmation.value = null
    if (action.kind === 'cancel') ElMessage.success('已取消排队。')
  } catch (cause) {
    if (current !== generation) return
    const text = labels[action.kind]
    const failure = getRequestError(cause, text.failure)
    if (failure.status === 409) {
      if (action.kind === 'cancel') unavailable.value = action
      error.value = text.conflict
    } else if (failure.status === 404 && failure.data?.error_code === 'TASK_NOT_FOUND'
      || action.kind === 'stop' && failure.status === 403) {
      unavailable.value = action
      error.value = '这条任务已不可查看，请核对最新任务列表。'
    } else {
      error.value = isWriteOutcomeUnconfirmed(failure) ? text.unconfirmed : failure.message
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
    v-if="available !== null"
    class="task-execution-button"
    size="small"
    plain
    :aria-label="`${labels[available.kind].title}，任务编号 ${taskId}`"
    @click="open"
  >
    {{ labels[available.kind].title }}
  </el-button>
  <el-dialog
    v-if="confirmation !== null"
    :model-value="true"
    :title="labels[confirmation.kind].title"
    width="min(480px, calc(100vw - 24px))"
    append-to-body
    :show-close="!submitting"
    :close-on-click-modal="false"
    :close-on-press-escape="!submitting"
    @update:model-value="close"
  >
    <p v-if="confirmation.kind === 'cancel'">
      仅取消本项任务（编号 {{ taskId }}）。其他任务仍需要的计算会继续。
    </p>
    <p
      v-else-if="checking"
      role="status"
    >
      正在核对任务的最新进度…
    </p>
    <template v-else-if="canConfirm || submitting">
      <p>
        停止本项任务（编号 {{ taskId }}）的{{ affectedStages }}。
      </p>
      <p v-if="retainedPeriods">
        保留{{ retainedPeriods }}已保存的分类成果和原选择。
      </p>
      <p v-else>
        保留原选择和已完整保存的成果。
      </p>
      <p>
        如果其他任务仍需要同一计算，该计算会继续。
      </p>
      <p v-if="kind === 'classification_change'">
        如果变化面积表已保存而制图仍未完成，只会停止本次制图。
      </p>
    </template>
    <p
      v-if="error !== null || !canConfirm && !submitting && !checking"
      role="alert"
    >
      {{ error ?? '任务进度已变化，请查看最新状态。' }}
    </p>
    <template #footer>
      <el-button
        :disabled="submitting"
        @click="close"
      >
        {{ error !== null || !canConfirm && !checking ? '关闭' : labels[confirmation.kind].proceed }}
      </el-button>
      <el-button
        v-if="error === null && (canConfirm || submitting)"
        type="danger"
        :loading="submitting"
        :disabled="submitting"
        @click="submit"
      >
        {{ labels[confirmation.kind].confirm }}
      </el-button>
    </template>
  </el-dialog>
</template>
