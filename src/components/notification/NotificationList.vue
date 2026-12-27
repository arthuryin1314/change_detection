<script setup lang="ts">
import type { NotificationItem } from '@/types/notification/messages'
import { formatMessageTime, outcomeDisplay } from '@/utils/notification/display'

defineProps<{
  items: NotificationItem[]
  pending: boolean
  markable?: boolean
}>()

const emit = defineEmits<{ open: [id: number]; read: [id: number] }>()
</script>

<template>
  <ul class="notification-list">
    <li
      v-for="item in items"
      :key="item.id"
      class="notification-row"
      :class="{ unread: item.read_at === null }"
    >
      <button
        type="button"
        class="notification-entry"
        :disabled="pending"
        @click="emit('open', item.id)"
      >
        <span
          v-if="item.read_at === null"
          class="notification-dot"
          aria-label="未读"
        />
        <span class="notification-copy">
          <span class="notification-title">{{ item.title }}</span>
          <time :datetime="item.created_at">{{ formatMessageTime(item.created_at) }}</time>
        </span>
        <span
          v-if="item.outcome !== null"
          class="notification-outcome"
          :class="item.outcome"
        >{{ outcomeDisplay[item.outcome].label }}</span>
      </button>
      <el-button
        v-if="markable && item.read_at === null"
        text
        type="primary"
        :disabled="pending"
        @click="emit('read', item.id)"
      >
        标为已读
      </el-button>
    </li>
  </ul>
</template>

<style scoped>
.notification-list {
  list-style: none;
  margin: 0;
  padding: 0;
}

.notification-row {
  display: flex;
  align-items: center;
  border-bottom: 1px solid #edf1f6;
  gap: 6px;
}

.notification-row:last-child {
  border-bottom: none;
}

.notification-entry {
  display: flex;
  align-items: center;
  gap: 8px;
  flex: 1;
  min-width: 0;
  padding: 12px 8px;
  background: none;
  border: 0;
  text-align: left;
  color: #24334a;
  cursor: pointer;
}

.notification-entry:enabled:hover {
  background: #f3f7fc;
}

.notification-entry:disabled {
  cursor: wait;
}

.notification-dot {
  flex: none;
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: #2667b1;
}

.notification-copy {
  display: grid;
  gap: 4px;
  flex: 1;
  min-width: 0;
}

.notification-title {
  overflow-wrap: anywhere;
}

.unread .notification-title {
  font-weight: 600;
}

time {
  color: #566781;
  font-size: 12px;
}

.notification-outcome {
  color: #586b86;
  white-space: nowrap;
  font-size: 12px;
}

.notification-outcome.success {
  color: #237450;
}

.notification-outcome.failed {
  color: #a93530;
}

.notification-outcome.partial {
  color: #805810;
}
</style>
