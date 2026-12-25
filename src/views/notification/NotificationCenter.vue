<script setup lang="ts">
import { computed, shallowRef, watch } from 'vue'
import { Bell } from '@element-plus/icons-vue'
import { ElMessage } from 'element-plus'
import { previewClearReadNotifications } from '@/api/notification/messages'
import { useNotificationStore } from '@/stores/notification'
import { useUsersStore } from '@/stores/users'
import type { OpenedNotification, ReadNotificationsPreview } from '@/types/notification/messages'
import { getRequestError } from '@/utils/http/apiError'
import NotificationDetail from './components/NotificationDetail.vue'
import NotificationList from './components/NotificationList.vue'
import NotificationReminders from './components/NotificationReminders.vue'
import { useNotificationPolling } from './notificationPolling'

const notifications = useNotificationStore()
const users = useUsersStore()
const recentOpen = shallowRef(false)
const allOpen = shallowRef(false)
const detail = shallowRef<OpenedNotification | null>(null)
const pending = shallowRef(false)
const listError = shallowRef<string | null>(null)
const listRefreshing = shallowRef(false)
const clearPreview = shallowRef<ReadNotificationsPreview | null>(null)
const recent = computed(() => notifications.items.slice(0, 5))
const canClear = computed(() => notifications.items.some(item => item.read_at !== null)
  || notifications.nextPage !== null)
useNotificationPolling(() => recentOpen.value || allOpen.value)

watch(recentOpen, opened => {
  if (opened) void load()
})

watch(() => detail.value !== null && notifications.canViewType(detail.value.item.operation_type), allowed => {
  if (!allowed && detail.value?.target.status !== 'forbidden') detail.value = null
}, { flush: 'sync' })

watch(() => users.userInfo?.is_admin, () => {
  recentOpen.value = false
  allOpen.value = false
  detail.value = null
  clearPreview.value = null
  listError.value = null
})

function reportFailure(cause: unknown, fallback: string): void {
  const failure = getRequestError(cause, fallback)
  if (failure.kind !== 'cancelled' && !failure.notified) ElMessage.error(failure.message)
}

async function load(append = false): Promise<void> {
  if (notifications.loading) return
  listError.value = null
  listRefreshing.value = !append
  try {
    await notifications.loadList(append ? 'older' : 'first')
  } catch (cause) {
    const failure = getRequestError(cause, '暂时无法读取消息，请稍后再试。')
    if (failure.kind !== 'cancelled' && !failure.notified) listError.value = failure.message
  } finally {
    listRefreshing.value = false
  }
}

function showAll(): void {
  recentOpen.value = false
  allOpen.value = true
  void load()
}

async function runAction(action: () => Promise<void>, fallback: string): Promise<void> {
  if (pending.value) return
  pending.value = true
  try {
    await action()
  } catch (cause) {
    reportFailure(cause, fallback)
  } finally {
    pending.value = false
  }
}

function open(id: number): void {
  void runAction(async () => {
    try {
      const result = await notifications.open(id)
      if (result === null) return
      recentOpen.value = false
      detail.value = result
    } catch (cause) {
      if (getRequestError(cause).status === 404) {
        notifications.dismiss(id)
        if (recentOpen.value || allOpen.value) void load()
        ElMessage.warning('这条消息已过期或已清除。')
        return
      }
      throw cause
    }
  }, '暂时无法打开这条消息，请稍后再试。')
}

function read(id: number | null): void {
  void runAction(() => notifications.markRead(id), '暂时无法标为已读，请稍后再试。')
}

function previewClear(): void {
  void runAction(async () => {
    const version = users.sessionVersion
    const permission = users.userInfo?.is_admin
    const preview = await previewClearReadNotifications()
    if (version === users.sessionVersion && permission === users.userInfo?.is_admin) clearPreview.value = preview
  }, '暂时无法核对已读消息数量，请稍后再试。')
}

function confirmClear(): void {
  const preview = clearPreview.value
  if (preview === null || preview.count === 0) return
  void runAction(async () => {
    const deleted = await notifications.clearRead(preview.before)
    if (deleted === null) return
    clearPreview.value = null
    ElMessage.success(`已清除 ${deleted} 条已读消息`)
    await load()
  }, '暂时无法清除已读消息，请稍后再试。')
}

function leaveForTarget(): void {
  detail.value = null
  allOpen.value = false
}
</script>

<template>
  <div class="notification-center">
    <el-popover
      v-model:visible="recentOpen"
      placement="bottom-end"
      trigger="click"
      :width="360"
      :popper-style="{ maxWidth: 'calc(100vw - 24px)' }"
      :persistent="false"
    >
      <template #reference>
        <button
          type="button"
          class="bell"
          :aria-label="`个人消息，${notifications.unreadCount} 条未读`"
          :aria-expanded="recentOpen"
        >
          <el-icon><Bell /></el-icon>
          <span
            v-if="notifications.unreadCount > 0"
            class="unread-badge"
            aria-hidden="true"
          >{{ notifications.unreadCount > 99 ? '99+' : notifications.unreadCount }}</span>
        </button>
      </template>
      <h2 class="recent-title">
        最近消息
      </h2>
      <p
        v-if="listError !== null"
        role="alert"
        class="list-error"
      >
        {{ listError }}
        <el-button
          text
          type="primary"
          @click="load()"
        >
          重试
        </el-button>
      </p>
      <p
        v-else-if="listRefreshing"
        role="status"
      >
        正在读取消息…
      </p>
      <p v-else-if="recent.length === 0">
        暂无消息
      </p>
      <NotificationList
        v-else
        :items="recent"
        :pending="pending"
        @open="open"
      />
      <div class="recent-footer">
        <el-button
          text
          type="primary"
          @click="showAll"
        >
          查看全部消息
        </el-button>
      </div>
    </el-popover>

    <NotificationReminders
      :visible="!recentOpen && !allOpen && detail === null"
      :items="notifications.reminders"
      :summaries="notifications.offlineSummaries"
      :pending="pending"
      @open="open"
      @dismiss="notifications.dismiss($event)"
      @dismiss-summary="notifications.dismissSummary($event)"
      @show-all="showAll"
    />

    <el-dialog
      v-model="allOpen"
      title="全部消息"
      width="min(660px, calc(100vw - 24px))"
      append-to-body
    >
      <div class="inbox-actions">
        <span>{{ notifications.unreadCount }} 条未读</span>
        <el-button
          :disabled="pending || notifications.loading || notifications.unreadCount === 0"
          @click="read(null)"
        >
          全部标为已读
        </el-button>
        <el-button
          :disabled="pending || notifications.loading || !canClear"
          @click="previewClear"
        >
          清空已读
        </el-button>
      </div>
      <div class="inbox-list">
        <p
          v-if="listError !== null"
          role="alert"
          class="list-error"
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
          v-else-if="listRefreshing"
          role="status"
        >
          正在读取消息…
        </p>
        <p
          v-else-if="notifications.items.length === 0"
          role="status"
        >
          暂无消息
        </p>
        <NotificationList
          v-else
          :items="notifications.items"
          :pending="pending || notifications.loading"
          markable
          @open="open"
          @read="read"
        />
        <div
          v-if="!listRefreshing && listError === null && notifications.nextPage !== null"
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
      </div>
    </el-dialog>

    <NotificationDetail
      v-if="detail !== null"
      :detail="detail"
      @close="detail = null"
      @navigate="leaveForTarget"
    />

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
  </div>
</template>

<style scoped>
.notification-center {
  position: relative;
}

.bell {
  position: relative;
  display: grid;
  place-items: center;
  width: 38px;
  height: 38px;
  background: transparent;
  color: #59718d;
  border: 0;
  border-radius: 8px;
  font-size: 25px;
  cursor: pointer;
}

.bell:hover, .bell[aria-expanded="true"] {
  background: #eef5fd;
  color: #235b9c;
}

.unread-badge {
  position: absolute;
  top: -6px;
  right: -7px;
  box-sizing: border-box;
  min-width: 16px;
  height: 16px;
  padding: 0 3px;
  border-radius: 8px;
  background: #b83232;
  color: white;
  border: 1px solid white;
  font-size: 10px;
  font-weight: 700;
  line-height: 14px;
}

.recent-title {
  margin: 0 0 4px;
  font-size: 16px;
  color: #24334a;
}

.recent-footer {
  display: flex;
  justify-content: center;
  margin-top: 8px;
}

.inbox-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-bottom: 8px;
}

.inbox-actions span {
  margin-right: auto;
}

.inbox-actions :deep(.el-button + .el-button) {
  margin-left: 0;
}

.inbox-list {
  max-height: 60vh;
  overflow: auto;
  overscroll-behavior: contain;
}

.inbox-more {
  display: flex;
  justify-content: center;
  padding-top: 12px;
}

.list-error {
  color: #b42318;
}
</style>
