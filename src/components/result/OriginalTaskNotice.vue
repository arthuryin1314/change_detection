<script setup lang="ts">
import type { RouteLocationRaw } from 'vue-router'

defineProps<{
  taskId: number
  loading: boolean
  error: string | null
  savedModel: string
  savedResult: RouteLocationRaw | null
}>()
const emit = defineEmits<{ retry: [] }>()
</script>

<template>
  <div class="original-task">
    <RouterLink :to="{ name: 'TaskCenter', query: { task: taskId } }">
      返回消息与任务中心
    </RouterLink>
    <span v-if="savedModel">原任务模型 {{ savedModel }}</span>
    <span
      v-if="loading"
      role="status"
    >正在恢复原任务…</span>
    <span
      v-else-if="error !== null"
      role="alert"
    >{{ error }}</span>
    <RouterLink
      v-if="error !== null && savedResult !== null"
      :to="savedResult"
    >
      查看已保存结果
    </RouterLink>
    <el-button
      v-if="error !== null"
      text
      size="small"
      @click="emit('retry')"
    >
      立即查询
    </el-button>
  </div>
</template>

<style scoped>
.original-task {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  padding: 8px 12px;
  color: #435c79;
  font-size: 13px;
}

.original-task [role='alert'] {
  color: #a13a30;
}

.original-task a {
  color: #215daa;
}
</style>
