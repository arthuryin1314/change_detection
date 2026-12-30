<script setup lang="ts">
import { computed } from 'vue'
import type { ModelValidationPhase, ModelValidationProgress, ModelVersionStatus } from '@/types/model/catalog'

const props = defineProps<{
  status: ModelVersionStatus
  progress?: ModelValidationProgress | null | undefined
  uploadElapsed?: number | undefined
}>()

const defaultPhase: Record<ModelVersionStatus, ModelValidationPhase> = {
  UPLOADING: 'QUEUED',
  BUILDING: 'PREPARING',
  VALIDATING: 'VALIDATING',
  AVAILABLE: 'COMPLETED',
  BUILD_FAILED: 'PREPARING',
  VALIDATION_FAILED: 'VALIDATING',
  OFFLINE: 'COMPLETED',
}
const phaseInfo: Record<ModelValidationPhase, { index: number; title: string; description?: string }> = {
  QUEUED: { index: 1, title: '等待准备运行环境', description: '模型包已受理，系统会自动开始准备运行环境。' },
  PREPARING: { index: 1, title: '正在准备运行环境' },
  WAITING_GPU: { index: 2, title: '正在等待显卡资源' },
  TEST_RUNNING: { index: 2, title: '正在试运行模型', description: '正在用测试影像运行模型。' },
  VALIDATING: { index: 2, title: '正在检查模型能否运行' },
  CHECKING_OUTPUT: { index: 3, title: '正在检查输出结果' },
  COMPLETED: { index: 4, title: '验证通过' },
}
const phase = computed(() => props.progress?.phase ?? defaultPhase[props.status])
const position = computed(() => phaseInfo[phase.value])
const failure = computed(() => props.progress?.failure)
const failed = computed(() => props.progress?.state === 'FAILED' || ['BUILD_FAILED', 'VALIDATION_FAILED'].includes(props.status))
const waiting = computed(() => props.progress?.waiting)

interface DisplayStep {
  title: string
  state: 'success' | 'wait' | 'error' | 'process'
  detail?: string | undefined
  elapsed?: string | undefined
}

function duration(seconds: number): string {
  if (seconds < 1) return '不足 1 秒'
  const wholeSeconds = Math.floor(seconds)
  return wholeSeconds < 60 ? `${wholeSeconds} 秒` : `${Math.floor(wholeSeconds / 60)} 分 ${wholeSeconds % 60} 秒`
}

const steps = computed(() => {
  const labels = [
    { title: '上传模型包' },
    { title: '准备运行环境', phase: 'PREPARING' },
    { title: '试运行模型', phase: 'TEST_RUNNING' },
    { title: '检查输出结果', phase: 'CHECKING_OUTPUT' },
  ]
  return labels.map(({ title, phase: stepPhase }, index): DisplayStep => {
    if (index === 0) {
      return { title, state: 'success', detail: props.uploadElapsed === undefined
        ? '已受理'
        : `已受理 · 传输耗时 ${duration(props.uploadElapsed)}` }
    }
    const record = props.progress?.steps.find(step => step.phase === stepPhase)
    if (index < position.value.index) {
      return { title, state: 'success', detail: record === undefined ? '已完成' : `耗时 ${duration(record.elapsed_seconds)}` }
    }
    if (index > position.value.index) {
      return { title, state: 'wait', detail: failed.value ? '未执行' : '待处理' }
    }
    if (failed.value) {
      return { title: `${title}失败`, state: 'error', detail: failure.value?.message }
    }
    const phaseRecord = props.progress?.steps.find(step => step.phase === phase.value)
    return {
      title: position.value.title,
      state: 'process',
      detail: waiting.value?.message ?? position.value.description,
      elapsed: phaseRecord === undefined ? undefined : duration(phaseRecord.elapsed_seconds),
    }
  })
})
</script>

<template>
  <el-steps
    direction="vertical"
    :active="position.index"
    aria-label="模型验证进度"
    class="validation-steps"
  >
    <el-step
      v-for="step in steps"
      :key="step.title"
      :status="step.state"
    >
      <template #title>
        {{ step.title }}
      </template>
      <template #description>
        <p v-if="step.detail">
          {{ step.detail }}
        </p>
        <p v-if="step.elapsed">
          已用 {{ step.elapsed }}
        </p>
      </template>
    </el-step>
  </el-steps>
  <p v-if="waiting?.auto_continue === false">
    需要人工处理后继续。
  </p>
  <p
    v-if="failure"
    role="alert"
  >
    {{ failure.next_action }}
  </p>
</template>

<style scoped>
.validation-steps :deep(.el-step__main) {
  padding-bottom: 13px;
}

.validation-steps :deep(.el-step__description p) {
  margin: 4px 0 0;
}

.validation-steps :deep(.el-step__head.is-process),
.validation-steps :deep(.el-step__title.is-process) {
  color: var(--el-color-primary);
  border-color: var(--el-color-primary);
}
</style>
