<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, shallowRef, useTemplateRef, watchPostEffect } from 'vue'
import { Close, InfoFilled } from '@element-plus/icons-vue'
import type { NotificationCounts, NotificationItem, NotificationOutcome, OfflineSummary } from '@/types/notification/messages'
import { messageAction, outcomeDisplay, reminderSubject, reminderTitle } from '@/utils/notification/display'

const { items, summaries } = defineProps<{
  items: NotificationItem[]
  summaries: OfflineSummary[]
  pending: boolean
  visible: boolean
}>()
const emit = defineEmits<{ open: [id: number]; downloadZip: [id: number]; dismiss: [id: number]; dismissSummary: [id: number]; showAll: [] }>()
const viewport = useTemplateRef<HTMLElement>('viewport')
const cards = useTemplateRef<HTMLElement>('cards')
const below = shallowRef(0)
const entries = computed(() => [...items, ...summaries].sort((left, right) => left.id - right.id))
let observer: ResizeObserver | undefined

function summaryText(counts: NotificationCounts): string {
  return (Object.keys(outcomeDisplay) as NotificationOutcome[])
    .map(outcome => `${outcomeDisplay[outcome].label} ${counts[outcome]} 条`).join('、')
}

function measure(): void {
  const scroller = viewport.value
  if (scroller === null || cards.value === null || scroller.clientHeight === 0) {
    below.value = 0
    return
  }
  const bottom = scroller.getBoundingClientRect().top + scroller.clientHeight
  below.value = Array.from(cards.value.children).filter(card => card.getBoundingClientRect().bottom > bottom + 1).length
}

function showBelow(): void {
  if (viewport.value === null || cards.value === null) return
  const scroller = viewport.value
  const top = scroller.getBoundingClientRect().top
  const next = Array.from(cards.value.children).find(card => card.getBoundingClientRect().bottom > top + scroller.clientHeight + 1)
  if (next === undefined) return
  const offset = next.getBoundingClientRect().top - top
  scroller.scrollTo({ top: scroller.scrollTop + (offset > 0 ? offset : scroller.clientHeight) })
}

onMounted(() => {
  observer = new ResizeObserver(measure)
})
watchPostEffect(() => {
  const scroller = viewport.value
  const content = cards.value
  observer?.disconnect()
  if (scroller === null || content === null || observer === undefined) return
  observer.observe(scroller)
  observer.observe(content)
  measure()
})
onBeforeUnmount(() => observer?.disconnect())
</script>

<template>
  <section
    v-if="entries.length > 0"
    v-show="visible"
    class="reminders"
    aria-label="新消息提醒"
  >
    <div
      ref="viewport"
      class="reminders-viewport"
      @scroll="measure"
      @wheel.stop
    >
      <div
        ref="cards"
        class="reminders-cards"
        aria-live="polite"
      >
        <template
          v-for="entry in entries"
          :key="entry.id"
        >
          <article
            v-if="'counts' in entry"
            class="reminder-card"
          >
            <el-icon class="reminder-icon">
              <InfoFilled />
            </el-icon>
            <div class="reminder-content">
              <p>离线期间收到新消息</p>
              <span>{{ summaryText(entry.counts) }}</span>
              <button
                type="button"
                class="reminder-action summary-action"
                @click="emit('showAll')"
              >
                查看全部消息
              </button>
            </div>
            <button
              type="button"
              class="reminder-close"
              aria-label="关闭离线消息汇总"
              @click.stop.prevent="emit('dismissSummary', entry.id)"
            >
              <el-icon><Close /></el-icon>
            </button>
          </article>
          <article
            v-else
            class="reminder-card"
          >
            <el-icon
              v-if="entry.outcome !== null"
              class="reminder-icon"
              :class="entry.outcome"
            >
              <component :is="outcomeDisplay[entry.outcome].icon" />
            </el-icon>
            <div class="reminder-content">
              <p>{{ reminderTitle(entry) }}</p>
              <div class="reminder-subject">
                {{ reminderSubject(entry) }}
              </div>
              <div
                v-if="entry.reason !== null"
                class="reminder-reason"
              >
                {{ entry.reason }}
              </div>
              <button
                v-if="entry.operation_type === 'change_zip' && entry.outcome === 'success'"
                type="button"
                class="reminder-action"
                :disabled="pending"
                @click="emit('downloadZip', entry.id)"
              >
                下载 ZIP
              </button>
              <button
                type="button"
                class="reminder-action"
                :disabled="pending"
                @click="emit('open', entry.id)"
              >
                {{ messageAction(entry.outcome) }}
              </button>
            </div>
            <button
              type="button"
              class="reminder-close"
              aria-label="稍后再看"
              title="稍后再看"
              @click.stop.prevent="emit('dismiss', entry.id)"
            >
              <el-icon><Close /></el-icon>
            </button>
          </article>
        </template>
      </div>
    </div>
    <button
      v-if="below > 0"
      type="button"
      class="reminders-more"
      @click="showBelow"
    >
      下方还有 {{ below }} 条消息
    </button>
  </section>
</template>

<style scoped>
.reminders {
  position: absolute;
  inset-block-start: calc(100% + 20px);
  inset-inline-end: -100px;
  z-index: 1600;
  width: min(380px, calc(100vw - 24px));
}

.reminders-viewport {
  max-height: calc(60vh - 36px);
  overflow: auto;
  overscroll-behavior: contain;
}

.reminders-cards {
  display: grid;
  gap: 12px;
  padding: 0 1px 2px;
}

.reminder-card {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  min-width: 0;
  padding: 13px;
  border: 1px solid #d7e1ec;
  border-radius: 9px;
  background: #fff;
  box-shadow: 0 2px 4px #24334a16;
}

.reminder-icon {
  color: #3e6897;
  font-size: 20px;
  margin-top: 1px;
}

.reminder-icon.success {
  color: #21835d;
}

.reminder-icon.failed {
  color: #bc3e36;
}

.reminder-icon.partial {
  color: #946716;
}

.reminder-content {
  flex: 1;
  min-width: 0;
  color: #536780;
  font-size: 13px;
  overflow-wrap: anywhere;
}

.reminder-content p {
  margin: 0 0 4px;
  line-height: 1.45;
  color: #24334a;
  font-size: 14px;
  font-weight: 600;
}

.reminder-subject {
  color: #34475e;
}

.reminder-reason {
  margin-top: 3px;
}

.reminder-close, .reminder-action, .reminders-more {
  cursor: pointer;
}

.reminder-close, .reminder-action {
  padding: 3px;
  border: 0;
  background: none;
  color: #235b9c;
}

.reminder-close {
  color: #596c86;
  font-size: 16px;
}

.reminder-close:hover, .reminder-action:enabled:hover {
  background: #edf4fc;
}

.reminder-action:disabled {
  cursor: wait;
}

.reminder-action + .reminder-action {
  margin-inline-start: 8px;
}

.summary-action {
  display: block;
}

.reminders-more {
  display: block;
  width: 100%;
  margin-top: 4px;
  min-height: 30px;
  border-radius: 6px;
  border: 1px solid #c4d6ea;
  background: #f2f7ff;
  color: #235b9c;
  font-weight: 600;
}

@media (max-width: 600px) {
  .reminders {
    inset-inline-end: -79px;
  }
}
</style>
