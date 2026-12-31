<script setup lang="ts">
import { computed, onScopeDispose, shallowRef, watch } from 'vue'
import { regenerateChangeMapping, stopChangeMapping } from '@/api/change/classification'
import { useUsersStore } from '@/stores/users'
import type { ChangeMappingProgress } from '@/types/change/classification'
import { changeMappingLabel } from '@/utils/change/classificationProgress'
import { getRequestError, isWriteOutcomeUnconfirmed } from '@/utils/http/apiError'
import { createRequestId } from '@/utils/http/requestId'

const { resultId, mapping, disabled = false } = defineProps<{
  resultId: number
  mapping: ChangeMappingProgress
  disabled?: boolean
}>()
const emit = defineEmits<{ refresh: [] }>()
const users = useUsersStore()
const confirmedAttempt = shallowRef<string | null>(null)
const submitting = shallowRef<'stop' | 'regenerate' | null>(null)
const feedback = shallowRef<{ message: string; error: boolean } | null>(null)
const checked = shallowRef<string | null>(null)
const attempt = computed(() => mapping.mapping_attempt_id ?? null)
const snapshot = computed(() => JSON.stringify([attempt.value, mapping.mapping_status]))
const canStop = computed(() => mapping.mapping_can_stop === true && attempt.value !== null)
const canRegenerate = computed(() => mapping.mapping_can_regenerate === true)
const busy = computed(() => submitting.value !== null || checked.value === snapshot.value)
const canConfirm = computed(() => !disabled && !busy.value && canStop.value && confirmedAttempt.value === attempt.value)
let retryId: { attempt: string | null; id: string } | null = null
let scope = 0

function reset(): void {
  scope += 1
  confirmedAttempt.value = null
  submitting.value = null
  feedback.value = null
  checked.value = null
  retryId = null
}

watch([() => users.sessionVersion, () => resultId], reset, { flush: 'sync' })
watch(attempt, () => { retryId = null })
watch(snapshot, () => {
  checked.value = null
  feedback.value = null
})
onScopeDispose(reset)

async function submit(action: 'stop' | 'regenerate'): Promise<void> {
  const expected = attempt.value
  if (disabled || busy.value || (action === 'stop' ? !canConfirm.value || expected === null : !canRegenerate.value)) return
  const currentScope = scope
  const previous = snapshot.value
  const result = resultId
  submitting.value = action
  feedback.value = null
  try {
    const receipt = action === 'stop' && expected !== null
      ? await stopChangeMapping(result, expected)
      : await regenerateChangeMapping(result, expected, requestId(expected))
    if (scope !== currentScope) return
    retryId = null
    const status = changeMappingLabel(receipt)
    if (snapshot.value === previous) {
      if (receipt.mapping_attempt_id !== expected || receipt.mapping_status !== mapping.mapping_status) checked.value = previous
      if (status !== null) feedback.value = { message: `${status}。`, error: false }
    }
  } catch (cause) {
    if (scope !== currentScope) return
    const failure = getRequestError(cause, '暂时无法提交制图操作，请查询最新进度。')
    if (failure.kind === 'cancelled' || failure.notified) return
    const unconfirmed = isWriteOutcomeUnconfirmed(failure)
    if (!unconfirmed) retryId = null
    feedback.value = {
      error: true,
      message: unconfirmed
        ? '暂时无法确认制图操作结果。变化面积表仍可查看，请查询最新进度。'
        : failure.message,
    }
  } finally {
    if (scope === currentScope) {
      submitting.value = null
      confirmedAttempt.value = null
      emit('refresh')
    }
  }
}

function requestId(expected: string | null): string {
  if (retryId === null || retryId.attempt !== expected) {
    retryId = { attempt: expected, id: createRequestId() }
  }
  return retryId.id
}

function closeConfirmation(): void {
  if (submitting.value === null) confirmedAttempt.value = null
}
</script>

<template>
  <div
    v-if="canStop || canRegenerate || feedback !== null"
    class="mapping-actions"
  >
    <el-button
      v-if="canStop"
      :disabled="disabled || busy"
      plain
      @click="confirmedAttempt = attempt"
    >
      停止制图
    </el-button>
    <el-button
      v-if="canRegenerate"
      :disabled="disabled || busy"
      :loading="submitting === 'regenerate'"
      plain
      @click="submit('regenerate')"
    >
      重新生成转移图
    </el-button>
    <p
      v-if="feedback !== null"
      :role="feedback.error ? 'alert' : 'status'"
    >
      {{ feedback.message }}
    </p>
  </div>

  <el-dialog
    v-if="confirmedAttempt !== null"
    :model-value="true"
    title="停止制图"
    width="min(480px, calc(100vw - 24px))"
    append-to-body
    :show-close="submitting === null"
    :close-on-click-modal="false"
    :close-on-press-escape="submitting === null"
    @update:model-value="closeConfirmation"
  >
    <p>这次操作只停止制作转移图，已保存的变化面积表和可用文件都会保留。之后可按需重新生成转移图。</p>
    <p
      v-if="!canConfirm && submitting === null"
      role="alert"
    >
      当前制图进度已变化，请核对最新状态。
    </p>
    <template #footer>
      <el-button
        :disabled="submitting !== null"
        @click="closeConfirmation"
      >
        返回
      </el-button>
      <el-button
        type="danger"
        :loading="submitting === 'stop'"
        :disabled="!canConfirm"
        @click="submit('stop')"
      >
        确认停止
      </el-button>
    </template>
  </el-dialog>
</template>

<style scoped>
.mapping-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin: 8px 0;
}

.mapping-actions p {
  margin: 0;
  color: #435c79;
}

.mapping-actions p[role='alert'] {
  color: #a13a30;
}
</style>
