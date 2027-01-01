<script setup lang="ts">
defineProps<{ taskId: number; processing: boolean }>()
</script>

<template>
  <div
    class="task-admission-notice"
    role="group"
    :aria-label="processing ? '已受理任务' : '任务详情'"
  >
    {{ processing ? '任务已受理，可以离开本页。稍后可在' : '可在' }}
    <RouterLink :to="{ name: 'TaskCenter', query: { task: taskId } }">
      消息与任务中心（任务编号 {{ taskId }}）
    </RouterLink>
    {{ processing ? '查看进度。' : '查看任务详情。' }}
  </div>
</template>

<style scoped>
.task-admission-notice {
  margin: 12px 0 0;
  font-size: 13px;
  line-height: 1.5;
}

.task-admission-notice a {
  color: var(--el-color-primary);
}
</style>
