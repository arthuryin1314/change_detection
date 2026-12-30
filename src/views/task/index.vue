<script setup lang="ts">
import { nextTick, watch } from 'vue'
import { ArrowLeft, List, Message } from '@element-plus/icons-vue'
import { useRoute, useRouter } from 'vue-router'
import PersonalTaskList from '@/components/task/PersonalTaskList.vue'
import NotificationInbox from '@/components/notification/NotificationInbox.vue'

const route = useRoute()
const router = useRouter()

watch(() => route.query.section, async section => {
  if (section !== 'messages') return
  await nextTick()
  document.getElementById('personal-messages')?.focus()
}, { immediate: true })

function returnToPage() {
  const from = window.history?.state?.taskCenterFrom
  return router.push(typeof from === 'string' ? from : '/database')
}

function selectTask(id: number) {
  return router.replace({ name: 'TaskCenter', query: { ...route.query, task: id } })
}
</script>

<template>
  <section class="center-page">
    <button
      type="button"
      class="return-link"
      @click="returnToPage"
    >
      <ArrowLeft aria-hidden="true" /> 返回上一页
    </button>
    <h1>消息与任务中心</h1>
    <div class="center-grid">
      <section
        class="center-panel"
        aria-labelledby="personal-tasks"
      >
        <h2 id="personal-tasks">
          <List aria-hidden="true" /> 我的任务
        </h2>
        <PersonalTaskList @select="selectTask" />
      </section>
      <section
        class="center-panel"
        aria-labelledby="personal-messages"
      >
        <h2
          id="personal-messages"
          tabindex="-1"
        >
          <Message aria-hidden="true" /> 个人消息
        </h2>
        <NotificationInbox />
        <p class="message-note">
          任务完成、失败或取消时会收到消息。
        </p>
      </section>
    </div>
  </section>
</template>

<style scoped>
.center-page {
  max-width: 1330px;
  margin-inline: auto;
  color: #22354c;
}

.return-link {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  border: 0;
  background: transparent;
  color: #295e9a;
  cursor: pointer;
  padding: 4px 0;
  font: inherit;
  font-size: 14px;
}

.return-link svg {
  width: 14px;
}

.center-page h1 {
  margin: 12px 0 20px;
  font-size: clamp(25px, 3vw, 32px);
}

.center-grid {
  display: grid;
  grid-template-columns: minmax(0, 1.25fr) minmax(0, 1fr);
  gap: 18px;
  align-items: start;
}

.center-panel {
  min-width: 0;
  padding: 16px;
  border: 1px solid #e2e9f2;
  border-radius: 11px;
  background: #fff;
}

.center-panel h2 {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0 0 12px;
  font-size: 17px;
}

.center-panel h2 svg {
  width: 19px;
  height: 19px;
  color: #4778af;
}

.message-note {
  color: #566e88;
  font-size: 13px;
  margin-bottom: 0;
}

@media (max-width: 900px) {
  .center-grid {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
