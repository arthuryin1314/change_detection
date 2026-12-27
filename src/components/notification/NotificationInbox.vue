<script setup lang="ts">
import { computed, onMounted, shallowRef, watch } from 'vue'
import { ElMessage } from 'element-plus'
import { previewClearReadNotifications } from '@/api/notification/messages'
import { useNotificationStore } from '@/stores/notification'
import { useUsersStore } from '@/stores/users'
import type { ReadNotificationsPreview } from '@/types/notification/messages'
import { getRequestError } from '@/utils/http/apiError'
import NotificationList from './NotificationList.vue'
import { useNotificationActions } from '@/composables/notification/useNotificationActions'

const { compact = false } = defineProps<{ compact?: boolean }>()
const emit = defineEmits<{ open: [] }>()
const notifications = useNotificationStore()
const users = useUsersStore()
const { pending, run, open } = useNotificationActions()
const listError = shallowRef<string | null>(null)
const clearPreview = shallowRef<ReadNotificationsPreview | null>(null)
const items = computed(() => compact ? notifications.items.slice(0, 5) : notifications.items)
const canClear = computed(() => notifications.items.some(item => item.read_at !== null) || notifications.nextPage !== null)

async function load(append = false): Promise<void> {
  if (notifications.loading) return
  listError.value = null
  try {
    await notifications.loadList(append ? 'older' : 'first')
  } catch (cause) {
    const failure = getRequestError(cause, '暂时无法读取消息，请稍后再试。')
    if (failure.kind !== 'cancelled' && !failure.notified) listError.value = failure.message
  }
}

watch([() => users.sessionVersion, () => users.userInfo?.is_admin], () => { clearPreview.value = null })
onMounted(() => { void load() })

function read(id: number | null): void {
  void run(() => notifications.markRead(id), '暂时无法标为已读，请稍后再试。')
}

function previewClear(): void {
  void run(async () => {
    const version = users.sessionVersion
    const permission = users.userInfo?.is_admin
    const preview = await previewClearReadNotifications()
    if (version === users.sessionVersion && permission === users.userInfo?.is_admin) clearPreview.value = preview
  }, '暂时无法核对已读消息数量，请稍后再试。')
}

function confirmClear(): void {
  const preview = clearPreview.value
  if (preview === null || preview.count === 0) return
  void run(async () => {
    const deleted = await notifications.clearRead(preview.before)
    if (deleted === null) return
    clearPreview.value = null
    ElMessage.success(`已清除 ${deleted} 条已读消息`)
    await load()
  }, '暂时无法清除已读消息，请稍后再试。')
}
</script>

<template>
  <div class="inbox-actions">
    <span>{{ notifications.unreadCount }} 条未读</span>
    <el-button
      size="small"
      :disabled="pending || notifications.loading || notifications.unreadCount === 0"
      @click="read(null)"
    >
      全部标为已读
    </el-button>
    <el-button
      v-if="!compact"
      size="small"
      :disabled="pending || notifications.loading || !canClear"
      @click="previewClear"
    >
      清空已读
    </el-button>
  </div>
  <p
    v-if="listError !== null"
    class="list-error"
    role="alert"
  >
    {{ listError }}
    <el-button
      text
      type="primary"
      @click="load()"
    >
      重新读取
    </el-button>
  </p>
  <p
    v-if="notifications.loading && items.length === 0"
    class="inbox-empty"
    role="status"
  >
    正在读取消息…
  </p>
  <p
    v-else-if="items.length === 0 && listError === null"
    class="inbox-empty"
    role="status"
  >
    暂无消息
  </p>
  <NotificationList
    v-else
    :items="items"
    :pending="pending || notifications.loading"
    :markable="!compact"
    @open="open($event, () => emit('open'))"
    @read="read"
  />
  <div
    v-if="!compact && notifications.nextPage !== null"
    class="inbox-more"
  >
    <el-button
      :loading="notifications.loading"
      :disabled="pending"
      @click="load(true)"
    >
      加载更多
    </el-button>
  </div>

  <el-dialog
    v-if="clearPreview !== null"
    :model-value="true"
    title="清空已读消息"
    width="min(440px, calc(100vw - 24px))"
    append-to-body
    :show-close="!pending"
    :close-on-click-modal="!pending"
    :close-on-press-escape="!pending"
    @update:model-value="clearPreview = null"
  >
    <p v-if="clearPreview.count === 0">
      当前没有已读消息可清除。
    </p>
    <p v-else>
      将清除 {{ clearPreview.count }} 条已读消息，未读消息和业务结果仍可查看。
    </p>
    <template #footer>
      <el-button
        :disabled="pending"
        @click="clearPreview = null"
      >
        {{ clearPreview.count === 0 ? '关闭' : '取消' }}
      </el-button>
      <el-button
        v-if="clearPreview.count > 0"
        type="danger"
        :loading="pending"
        @click="confirmClear"
      >
        确认清空
      </el-button>
    </template>
  </el-dialog>
</template>

<style scoped>
.inbox-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-bottom: 8px;
}

.inbox-actions span {
  margin-right: auto;
  color: #526782;
  font-size: 13px;
}

.inbox-actions :deep(.el-button + .el-button) {
  margin-left: 0;
}

.inbox-more {
  display: flex;
  justify-content: center;
  padding-top: 12px;
}

.list-error {
  color: #b42318;
}

.inbox-empty {
  color: #526782;
}
</style>
