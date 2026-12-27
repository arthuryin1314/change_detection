<script setup lang="ts">
import { computed, shallowRef } from 'vue'
import { useRouter } from 'vue-router'
import type { OpenedNotification } from '@/types/notification/messages'
import { formatMessageTime, notificationTarget } from '@/utils/notification/display'

const { detail } = defineProps<{ detail: OpenedNotification }>()
const emit = defineEmits<{ close: []; navigate: [] }>()
const router = useRouter()
const target = computed(() => notificationTarget(detail))
const navigating = shallowRef(false)
const navigationError = shallowRef(false)

async function navigate(): Promise<void> {
  if (navigating.value || target.value === null) return
  navigating.value = true
  navigationError.value = false
  try {
    if (await router.push(target.value.location)) {
      navigationError.value = true
    } else {
      emit('navigate')
    }
  } catch {
    navigationError.value = true
  } finally {
    navigating.value = false
  }
}
</script>

<template>
  <el-dialog
    :model-value="true"
    title="消息详情"
    width="min(480px, calc(100vw - 24px))"
    append-to-body
    @update:model-value="emit('close')"
  >
    <p v-if="detail.target.status === 'forbidden'">
      你无权查看这条消息对应的记录。
    </p>
    <template v-else>
      <h3 class="detail-title">
        {{ detail.item.title }}
      </h3>
      <time :datetime="detail.item.created_at">{{ formatMessageTime(detail.item.created_at) }}</time>
      <p v-if="detail.item.reason !== null">
        {{ detail.item.reason }}
      </p>
      <p v-if="detail.target.status === 'deleted'">
        对应记录已删除，无法继续查看。
      </p>
      <p v-if="detail.target.status === 'expired'">
        对应记录已过期。
      </p>
    </template>
    <p
      v-if="navigationError"
      role="alert"
    >
      暂时无法打开对应页面，请稍后再试。
    </p>
    <template #footer>
      <el-button @click="emit('close')">
        关闭
      </el-button>
      <el-button
        v-if="target !== null"
        type="primary"
        :loading="navigating"
        @click="navigate"
      >
        {{ target.label }}
      </el-button>
    </template>
  </el-dialog>
</template>

<style scoped>
.detail-title {
  margin: 0 0 8px;
  color: #24334a;
  overflow-wrap: anywhere;
}

time {
  color: #566781;
  font-size: 12px;
}
</style>
