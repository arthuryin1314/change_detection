<script setup lang="ts">
import { computed } from 'vue'
import { changeProcessingPhases, type ChangePeriodFeedback } from '../changeProgress'

const props = defineProps<{
  phase: string
  message: string
  periods?: ChangePeriodFeedback
  retryable?: boolean
}>()

const steps = ['检查输入', '准备任务', '两期分类', '计算转移矩阵', '生成结果文件', '完成']
const activeStep = computed(() => (
  props.phase === 'SUCCEEDED' ? steps.length : changeProcessingPhases.get(props.phase)?.step ?? -1
))
const failed = computed(() => props.phase === 'FAILED')
const periodRows = computed(() => {
  if (props.periods === undefined) return []
  return [
    { label: '变化前', ...props.periods.before },
    { label: '变化后', ...props.periods.after },
  ]
})
</script>

<template>
  <section
    class="analysis-progress"
    aria-label="变化分析进度"
  >
    <ElSteps
      :active="activeStep"
      finish-status="success"
      align-center
    >
      <ElStep
        v-for="(step, index) in steps"
        :key="step"
        :title="failed && index === steps.length - 1 ? '失败' : step"
        :status="failed && index === steps.length - 1 ? 'error' : undefined"
      />
    </ElSteps>

    <p
      class="analysis-message"
      role="status"
    >
      {{ message }}
    </p>

    <dl
      v-if="periodRows.length > 0"
      class="period-progress-list"
    >
      <div
        v-for="period in periodRows"
        :key="period.label"
        class="period-progress"
      >
        <dt>{{ period.label }}</dt>
        <dd>
          <span
            v-if="period.source"
            class="period-source"
          >
            {{ period.source }}
          </span>
          <span :class="{ 'period-failure': period.failed }">
            {{ period.status }}
          </span>
          <span
            v-if="period.reason"
            class="period-failure period-reason"
          >
            {{ period.reason }}
          </span>
        </dd>
      </div>
    </dl>
    <p
      v-if="retryable"
      class="analysis-message"
    >
      此任务可以重试，重试会使用新的请求标识并保留原任务记录。
    </p>
  </section>
</template>

<style scoped>
.analysis-progress {
  margin-top: 18px;
  padding: 16px;
  border: 1px solid #e5eaf1;
  border-radius: 10px;
  background: #f8fafc;
}

.analysis-progress :deep(.el-step__title) {
  font-size: 13px;
  line-height: 1.5;
  overflow-wrap: anywhere;
}

.analysis-message {
  margin: 12px 0 0;
  color: #344054;
}

.period-progress-list {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
  margin: 10px 0 0;
}

.period-progress {
  padding: 8px 12px;
  border: 1px solid #e5eaf1;
  border-radius: 8px;
  background: #fff;
  overflow-wrap: anywhere;
}

.period-progress dt {
  color: #344054;
  font-weight: 650;
}

.period-progress dd {
  margin: 4px 0 0;
  color: #475467;
}

.period-source,
.period-reason {
  display: block;
}

.period-failure {
  color: #b42318;
}
</style>
