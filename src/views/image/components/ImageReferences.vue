<script setup lang="ts">
import { computed } from 'vue'
import type { RouteLocationRaw } from 'vue-router'
import { inferenceHistoryRoute } from '@/router/taskNavigation'
import type { ImageReference } from '@/types/image/catalog'
import { taskStatuses, type TaskStatus } from '@/types/task/center'
import { taskKindLabels, taskStatusLabels } from '@/utils/task/display'

const props = defineProps<{ references: ImageReference[] }>()
const tasks = computed(() => props.references.filter(reference => reference.task_id !== null || !reference.history_available))
const histories = computed(() => {
  const results = new Map<string, ImageReference>()
  for (const reference of props.references) {
    if (reference.history_available) results.set(historyKey(reference), reference)
  }
  return [...results.values()]
})

function historyKey({ kind, business_id }: ImageReference): string {
  return `${kind}:${business_id}`
}

function statusLabel(status: string): string {
  if (taskStatuses.includes(status as TaskStatus)) return taskStatusLabels[status as TaskStatus]
  if (status === 'TIMEOUT') return '执行超时'
  return status === 'PROCESSING' ? '进行中' : '状态待核实'
}

function taskRoute({ task_id }: ImageReference): RouteLocationRaw {
  return task_id === null ? { name: 'TaskCenter' } : { name: 'TaskCenter', query: { task: task_id } }
}

</script>

<template>
  <section
    class="references"
    aria-label="原图使用记录"
  >
    <template v-if="tasks.length > 0">
      <h3>任务</h3>
      <ul>
        <li
          v-for="reference in tasks"
          :key="reference.task_id ?? historyKey(reference)"
        >
          <span>{{ taskKindLabels[reference.kind] }} · {{ statusLabel(reference.status) }} · 编号 {{ reference.task_id ?? reference.business_id }}</span>
          <RouterLink
            :to="taskRoute(reference)"
            target="_blank"
            rel="noopener"
          >
            {{ reference.task_id === null ? '前往任务中心' : '查看任务' }}
          </RouterLink>
        </li>
      </ul>
    </template>
    <template v-if="histories.length > 0">
      <h3>历史记录</h3>
      <ul>
        <li
          v-for="reference in histories"
          :key="historyKey(reference)"
        >
          <span>{{ taskKindLabels[reference.kind] }} · 编号 {{ reference.business_id }}</span>
          <RouterLink
            :to="inferenceHistoryRoute(reference.kind, reference.business_id)"
            target="_blank"
            rel="noopener"
          >
            查看历史
          </RouterLink>
        </li>
      </ul>
    </template>
  </section>
</template>

<style scoped>
.references {
  max-height: 36vh;
  overflow: auto;
}

h3 {
  margin: 12px 0 4px;
  font-size: 1em;
}

ul {
  margin: 0;
  padding: 0;
  list-style: none;
}

li {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  column-gap: 8px;
  padding: 6px 0;
  border-bottom: 1px solid var(--el-border-color-lighter);
  overflow-wrap: anywhere;
}

a {
  color: var(--el-color-primary);
  text-decoration: underline;
}
</style>
