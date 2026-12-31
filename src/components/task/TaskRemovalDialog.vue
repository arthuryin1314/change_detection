<script setup lang="ts">
import { computed, onMounted, onScopeDispose, shallowRef, watch } from 'vue'
import { ElMessage } from 'element-plus'
import { previewTaskRemoval } from '@/api/task/center'
import { useTaskCenterStore } from '@/stores/taskCenter'
import { useUsersStore } from '@/stores/users'
import type { PersonalTask, TaskRemovalPreview } from '@/types/task/center'
import { getRequestError, isWriteOutcomeUnconfirmed } from '@/utils/http/apiError'
import { taskKindLabels, taskRemovalLabel, taskTime } from '@/utils/task/display'

const { task } = defineProps<{ task: PersonalTask }>()
const emit = defineEmits<{ close: []; removed: [] }>()
const users = useUsersStore()
const center = useTaskCenterStore()
const session = users.sessionVersion
const controller = new AbortController()
const state = shallowRef<
  | { step: 'loading' }
  | { step: 'ready' | 'confirming'; preview: TaskRemovalPreview }
  | { step: 'error'; message: string; canPreview: boolean }
>({ step: 'loading' })
const confirming = computed(() => state.value.step === 'confirming')
const preview = computed(() => 'preview' in state.value ? state.value.preview : null)

function isCurrent() {
  return session === users.sessionVersion && !controller.signal.aborted
}

function showFailure(cause: unknown, submitted: boolean) {
  if (!isCurrent()) return
  const failure = getRequestError(cause, submitted ? '暂时无法移除任务，请重新预览。' : '暂时无法预览移除影响，请重试。')
  const code = failure.data?.error_code
  const missingTask = failure.status === 404 && code === 'TASK_NOT_FOUND'
  let message = failure.message
  if (missingTask) {
    center.markTaskUnavailable(task.id)
    message = '这条任务已不可查看。请关闭窗口，查看最新任务列表。'
  } else if (code === 'TASK_REMOVAL_PREVIEW_EXPIRED') {
    message = '这次预览已失效，请重新预览后再确认。'
  } else if (submitted && isWriteOutcomeUnconfirmed(failure)) {
    message = `${failure.message} 可重新预览，核对这条记录是否仍可移除。`
  }
  const canPreview = !missingTask && failure.status !== 403
    && code !== 'TASK_NOT_REMOVABLE' && failure.kind !== 'session-expired'
  state.value = { step: 'error', message, canPreview }
}

async function loadPreview() {
  state.value = { step: 'loading' }
  try {
    const result = await previewTaskRemoval(task.id, controller.signal)
    if (isCurrent()) state.value = { step: 'ready', preview: result }
  } catch (cause) {
    showFailure(cause, false)
  }
}

async function submit() {
  const current = state.value
  if (current.step !== 'ready' || !isCurrent()) return
  state.value = { step: 'confirming', preview: current.preview }
  try {
    await center.removeTerminalTask(task.id, current.preview.confirmation_token)
  } catch (cause) {
    showFailure(cause, true)
    return
  }
  if (!isCurrent()) return
  emit('removed')
  emit('close')
  ElMessage({ type: 'success', message: `已移除${task.status === 'CANCELLED' ? '取消' : task.status === 'STOPPED' ? '停止' : '失败'}记录。` })
}

function close() {
  if (confirming.value) return
  controller.abort()
  emit('close')
}

onMounted(loadPreview)
onScopeDispose(() => controller.abort())
watch(() => users.sessionVersion, () => emit('close'), { flush: 'sync' })
</script>

<template>
  <el-dialog
    :model-value="true"
    :title="taskRemovalLabel(task) ?? undefined"
    width="min(520px, calc(100vw - 24px))"
    append-to-body
    :show-close="!confirming"
    :close-on-click-modal="false"
    :close-on-press-escape="!confirming"
    @update:model-value="close"
  >
    <p class="task-name">
      <strong>{{ task.title }}</strong>
    </p>
    <p class="task-summary">
      任务编号 {{ task.id }} · {{ taskKindLabels[task.kind] }} · <time :datetime="task.created_at">{{ taskTime(task.created_at) }}</time> 提交
    </p>
    <p
      v-if="state.step === 'loading'"
      role="status"
    >
      正在核对这条记录使用的原图…
    </p>
    <p
      v-else-if="state.step === 'error'"
      class="removal-error"
      role="alert"
    >
      {{ state.message }}
    </p>
    <template v-else-if="preview !== null">
      <template v-if="preview.images.length">
        <p>移除后将解除这条记录对以下原图的引用：</p>
        <ul class="removal-list">
          <li
            v-for="image in preview.images"
            :key="image.id"
          >
            {{ image.name }}（编号 {{ image.id }}）
          </li>
        </ul>
      </template>
      <p v-else>
        这条记录没有需要解除的原图引用。
      </p>
      <template v-if="preview.retained_results.length">
        <p>以下独立地物识别成果将保留：</p>
        <ul class="removal-list">
          <li
            v-for="result in preview.retained_results"
            :key="result.id"
          >
            {{ result.name }}
          </li>
        </ul>
      </template>
      <p>移除后无法重试这条记录。本次操作不会删除原图。</p>
      <p
        v-if="confirming"
        role="status"
      >
        正在移除，请保留当前页面…
      </p>
    </template>
    <template #footer>
      <el-button
        :disabled="confirming"
        @click="close"
      >
        {{ state.step === 'error' ? '关闭' : '取消' }}
      </el-button>
      <el-button
        v-if="state.step === 'error' && state.canPreview"
        type="primary"
        @click="loadPreview"
      >
        重新预览
      </el-button>
      <el-button
        v-if="preview !== null"
        type="danger"
        :disabled="confirming"
        :loading="confirming"
        @click="submit"
      >
        确认移除
      </el-button>
    </template>
  </el-dialog>
</template>

<style scoped>
.task-name {
  margin: 0 0 4px;
  color: #22354c;
  overflow-wrap: anywhere;
}

.task-summary {
  margin: 0;
  color: #536982;
  font-size: 13px;
}

.removal-list {
  padding-inline-start: 22px;
  overflow-wrap: anywhere;
}

.removal-error {
  color: #a13a30;
}
</style>
