<script setup lang="ts">
import { computed, shallowRef, watch } from 'vue'
import { ArrowRight, Bell } from '@element-plus/icons-vue'
import { useRoute, useRouter } from 'vue-router'
import { taskIdFromQuery } from '@/router/taskNavigation'
import { useChangeZipsStore } from '@/stores/changeZips'
import { useNotificationStore } from '@/stores/notification'
import { useTaskCenterStore } from '@/stores/taskCenter'
import { useUsersStore } from '@/stores/users'
import { getRequestError } from '@/utils/http/apiError'
import PersonalTaskList from '@/components/task/PersonalTaskList.vue'
import TaskDetailDialog from '@/components/task/TaskDetailDialog.vue'
import NotificationInbox from '@/components/notification/NotificationInbox.vue'
import { useNotificationActions } from '@/composables/notification/useNotificationActions'
import NotificationDetail from './components/NotificationDetail.vue'
import NotificationReminders from './components/NotificationReminders.vue'
import { useNotificationPolling } from './notificationPolling'

const route = useRoute()
const router = useRouter()
const notifications = useNotificationStore()
const center = useTaskCenterStore()
const zips = useChangeZipsStore()
const users = useUsersStore()
const tab = shallowRef<'tasks' | 'messages'>('tasks')
const { pending, open, openDetails, run } = useNotificationActions()
const messageTaskId = computed(() => {
  const opened = notifications.opened
  return opened !== null && 'task_id' in opened.target ? opened.target.task_id : null
})
const routeTaskId = computed(() => route.name === 'TaskCenter' ? taskIdFromQuery(route.query.task) : null)
const detailId = computed(() => messageTaskId.value ?? center.selectedTaskId ?? routeTaskId.value)
useNotificationPolling(() => (center.drawerOpen && tab.value === 'messages') || route.name === 'TaskCenter')

watch(() => users.userInfo?.is_admin, () => {
  center.drawerOpen = false
  notifications.opened = null
})

function showTask(id: number) {
  center.selectedTaskId = id
}

function closeDetail() {
  if (messageTaskId.value !== null) notifications.opened = null
  else if (center.selectedTaskId !== null) center.selectedTaskId = null
  else if (routeTaskId.value !== null) {
    const query = { ...route.query }
    delete query.task
    void router.replace({ name: 'TaskCenter', query })
  }
}

function leaveForTask() {
  center.drawerOpen = false
  if (messageTaskId.value !== null) notifications.opened = null
  center.selectedTaskId = null
}

function downloadZipReminder(id: number) {
  void run(async () => {
    const version = users.sessionVersion
    let detail = await openDetails(id, { showDetails: false })
    if (detail === null) return
    let downloaded = false
    try {
      const { target } = detail
      if (target.status !== 'available' || !('task_id' in target)) return
      if (await center.loadDetail(target.task_id) === null) return
      const original = center.task(target.task_id)?.zip_item
      if (original?.status !== 'ready') return
      const latest = await zips.lookup(original.result_id)
      if (latest?.id !== original.id || latest.status !== 'ready' || version !== users.sessionVersion) return
      await zips.download(latest.id)
      downloaded = true
    } catch (error) {
      if (getRequestError(error).data?.error_code !== 'EXPORT_SOURCE_DELETED') throw error
      detail = { ...detail, target: { status: 'deleted' } }
    } finally {
      if (!downloaded && version === users.sessionVersion) notifications.opened = detail
    }
  }, '暂时无法下载 ZIP，请稍后重试。')
}

function showAll(section = tab.value) {
  const from = route.name === 'TaskCenter' ? undefined : route.fullPath
  center.drawerOpen = false
  void run(async () => {
    await router.push({
      name: 'TaskCenter',
      query: section === 'messages' ? { section: 'messages' } : {},
      state: from === undefined ? undefined : { taskCenterFrom: from },
    })
  }, '暂时无法打开消息与任务中心，请稍后再试。')
}
</script>

<template>
  <div class="notification-center">
    <button
      type="button"
      class="bell"
      :aria-label="`消息与任务中心，${notifications.unreadCount} 条未读`"
      :aria-expanded="center.drawerOpen"
      title="消息与任务中心"
      @click="center.drawerOpen = !center.drawerOpen"
    >
      <Bell aria-hidden="true" />
      <span
        v-if="notifications.unreadCount > 0"
        class="unread-badge"
        aria-hidden="true"
      >
        {{ notifications.unreadCount > 99 ? '99+' : notifications.unreadCount }}
      </span>
    </button>

    <el-drawer
      v-model="center.drawerOpen"
      title="消息与任务中心"
      size="min(470px, 100vw)"
      header-class="task-drawer-header"
      append-to-body
      destroy-on-close
    >
      <div class="drawer-layout">
        <div
          class="drawer-tabs"
          aria-label="切换任务和消息"
        >
          <button
            type="button"
            :aria-pressed="tab === 'tasks'"
            @click="tab = 'tasks'"
          >
            我的任务<template v-if="center.activeCount">
              ({{ center.activeCount }})
            </template>
          </button>
          <button
            type="button"
            :aria-pressed="tab === 'messages'"
            @click="tab = 'messages'"
          >
            个人消息
            <span
              v-if="notifications.unreadCount"
              class="tab-badge"
            >{{ notifications.unreadCount }}</span>
          </button>
        </div>
        <section class="drawer-content">
          <PersonalTaskList
            v-if="center.drawerOpen && tab === 'tasks'"
            compact
            @select="showTask"
          />
          <NotificationInbox
            v-else-if="center.drawerOpen"
            compact
            @open="center.drawerOpen = false"
          />
        </section>
        <div class="drawer-footer">
          <button
            type="button"
            class="drawer-more"
            @click="showAll()"
          >
            {{ tab === 'tasks' ? '查看全部任务' : '查看全部消息' }} <ArrowRight aria-hidden="true" />
          </button>
          <p>任务完成或失败时会收到消息。</p>
        </div>
      </div>
    </el-drawer>

    <NotificationReminders
      :items="notifications.reminders"
      :summaries="notifications.offlineSummaries"
      :pending="pending"
      :visible="!center.drawerOpen && detailId === null && notifications.opened === null"
      @open="open($event, () => { center.drawerOpen = false })"
      @download-zip="downloadZipReminder"
      @dismiss="notifications.dismiss($event)"
      @dismiss-summary="notifications.dismissSummary($event)"
      @show-all="showAll('messages')"
    />

    <TaskDetailDialog
      v-if="detailId !== null"
      :id="detailId"
      :key="`${users.sessionVersion}:${detailId}`"
      :message="messageTaskId !== null ? notifications.opened?.item ?? null : null"
      :allow-removal="route.name === 'TaskCenter'"
      @close="closeDetail"
      @navigate="leaveForTask"
    />
    <NotificationDetail
      v-else-if="notifications.opened !== null"
      :detail="notifications.opened"
      @close="notifications.opened = null"
      @navigate="notifications.opened = null"
    />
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
  cursor: pointer;
}

.bell svg {
  width: 25px;
  height: 25px;
}

.bell:hover, .bell[aria-expanded="true"] {
  background: #eef5fd;
  color: #235b9c;
}

.unread-badge, .tab-badge {
  display: inline-block;
  min-width: 16px;
  padding: 1px 4px;
  border-radius: 9px;
  background: #b83232;
  color: white;
  text-align: center;
  font-size: 11px;
  line-height: 15px;
}

.unread-badge {
  position: absolute;
  top: -2px;
  right: -6px;
  border: 1px solid white;
}

.drawer-layout {
  display: flex;
  flex-direction: column;
  height: 100%;
  gap: 12px;
}

:global(.task-drawer-header.el-drawer__header) {
  margin-bottom: 0;
}

.drawer-tabs {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 4px;
  padding: 4px;
  border-radius: 8px;
  background: #edf3fa;
}

.drawer-tabs button {
  padding: 9px 4px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: #506884;
  font: inherit;
  font-weight: 600;
  cursor: pointer;
}

.drawer-tabs button[aria-pressed='true'] {
  background: #fff;
  color: #215daa;
  box-shadow: 0 1px 4px #2039511c;
}

.drawer-content {
  flex: 1;
  min-height: 0;
  overflow: auto;
  overscroll-behavior: contain;
}

.drawer-more {
  display: flex;
  justify-content: center;
  align-items: center;
  gap: 7px;
  width: 100%;
  padding: 9px 12px;
  border: 0;
  border-radius: 8px;
  color: #fff;
  background: #2867b4;
  font: inherit;
  font-weight: 600;
  cursor: pointer;
}

.drawer-more:hover {
  background: #1c559b;
}

.drawer-more svg {
  width: 14px;
  height: 14px;
}

.drawer-footer p {
  margin: 10px 0 0;
  color: #576e88;
  font-size: 13px;
  text-align: center;
}
</style>
