<script setup lang="ts" generic="DeleteId extends string | number">
import { computed } from 'vue'
import type { HistoryListStatus } from '@/composables/history/resultHistorySession'

export interface HistoryListRow<DeleteId> {
  id: string | number
  deleteId: DeleteId | null
  title: string
  subtitle: string
  completedAt: string | null
  statusLabel: string
  statusType: 'success' | 'warning' | 'info'
}

const props = defineProps<{
  rows: HistoryListRow<DeleteId>[]
  total: number
  page: number
  pageSize: number
  selectedId: string | number | null
  status: HistoryListStatus
  error: string | null
}>()

const emit = defineEmits<{
  open: [id: string | number]
  pageChange: [page: number]
  retry: []
  previewDeletion: []
}>()

const checkedIds = defineModel<DeleteId[]>('checkedIds', { required: true })
const selectableIds = computed(() => props.rows.flatMap(row => row.deleteId === null ? [] : [row.deleteId]))
const allChecked = computed(() => selectableIds.value.every(id => checkedIds.value.includes(id)))

function selectPage(event: Event): void {
  if (props.status !== 'ready') return
  checkedIds.value = (event.target as HTMLInputElement).checked ? selectableIds.value : []
}

function selectRow(id: DeleteId, event: Event): void {
  if (props.status !== 'ready') return
  checkedIds.value = (event.target as HTMLInputElement).checked
    ? [...checkedIds.value, id]
    : checkedIds.value.filter(checkedId => checkedId !== id)
}

function formatDate(value: string | null): string {
  if (value === null) return '完成时间未记录'
  return new Intl.DateTimeFormat('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).format(new Date(value))
}
</script>

<template>
  <section class="history-list-panel">
    <div class="list-heading">
      <div>
        <p class="eyebrow">
          SAVED RESULTS
        </p>
        <h2>已保存结果</h2>
      </div>
      <span>{{ total }} 条</span>
    </div>

    <div
      v-if="status === 'ready' && selectableIds.length > 0"
      class="deletion-toolbar"
    >
      <label>
        <input
          type="checkbox"
          aria-label="全选本页"
          :checked="allChecked"
          :indeterminate.prop="checkedIds.length > 0 && !allChecked"
          @change="selectPage"
        >
        全选本页
      </label>
      <el-button
        size="small"
        type="danger"
        plain
        :disabled="checkedIds.length === 0"
        @click="emit('previewDeletion')"
      >
        查看可删除的记录
      </el-button>
    </div>

    <el-alert
      v-if="status === 'error'"
      :title="error || '暂时无法读取历史记录，请稍后刷新页面。'"
      type="error"
      :closable="false"
      show-icon
    >
      <template #default>
        <el-button
          text
          type="primary"
          @click="emit('retry')"
        >
          重新加载
        </el-button>
      </template>
    </el-alert>

    <div
      v-else-if="status === 'empty'"
      class="empty-state"
    >
      <el-empty description="暂无已保存结果" />
    </div>

    <div
      v-else
      v-loading="status === 'loading'"
      class="result-list"
    >
      <div
        v-for="row in rows"
        :key="row.id"
        class="result-row"
      >
        <input
          v-if="row.deleteId !== null"
          type="checkbox"
          :aria-label="`选择 ${row.title}`"
          :checked="checkedIds.includes(row.deleteId)"
          :disabled="status !== 'ready'"
          @change="selectRow(row.deleteId, $event)"
        >
        <button
          type="button"
          class="result-card"
          :class="{ selected: selectedId === row.id }"
          @click="emit('open', row.id)"
        >
          <span class="card-copy">
            <strong>{{ row.title }}</strong>
            <small>{{ row.subtitle }}</small>
            <time>{{ formatDate(row.completedAt) }}</time>
          </span>
          <el-tag
            :type="row.statusType"
            effect="plain"
          >
            {{ row.statusLabel }}
          </el-tag>
        </button>
      </div>
      <div
        v-if="rows.length === 0"
        class="loading-placeholder"
      />
    </div>

    <el-pagination
      v-if="total > pageSize"
      class="pagination"
      background
      layout="prev, pager, next"
      :current-page="page"
      :page-size="pageSize"
      :total="total"
      @current-change="emit('pageChange', $event)"
    />
  </section>
</template>

<style scoped>
.history-list-panel {
  min-width: 0;
  padding: 20px;
  border: 1px solid #dbe3ee;
  border-radius: 16px;
  background: #fff;
  box-shadow: 0 12px 32px rgba(15, 23, 42, 0.07);
}

.list-heading {
  display: flex;
  margin-bottom: 16px;
  align-items: flex-end;
  justify-content: space-between;
  gap: 12px;
}

.list-heading h2,
.eyebrow {
  margin: 0;
}

.list-heading h2 {
  margin-top: 4px;
  color: #172033;
  font-size: 20px;
}

.list-heading > span {
  color: #667085;
  font-size: 13px;
}

.eyebrow {
  color: #2563eb;
  font-size: 11px;
  font-weight: 800;
  letter-spacing: 0.12em;
}

.result-list {
  display: grid;
  min-height: 250px;
  align-content: start;
  gap: 10px;
}

.deletion-toolbar,
.deletion-toolbar label,
.result-row {
  display: flex;
  align-items: center;
  gap: 8px;
}

.deletion-toolbar {
  margin-bottom: 12px;
  justify-content: space-between;
  font-size: 13px;
}

.result-card {
  display: flex;
  min-width: 0;
  width: 100%;
  padding: 13px;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  border: 1px solid #e5eaf1;
  border-radius: 10px;
  background: #fff;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
  transition: border-color 0.16s ease, background-color 0.16s ease;
}

.result-card:hover,
.result-card.selected {
  border-color: #93c5fd;
  background: #eff6ff;
}

.card-copy {
  display: grid;
  min-width: 0;
  gap: 4px;
}

.card-copy strong,
.card-copy small,
.card-copy time {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.card-copy strong {
  color: #172033;
}

.card-copy small,
.card-copy time {
  color: #667085;
  font-size: 12px;
}

.empty-state,
.loading-placeholder {
  min-height: 250px;
}

.pagination {
  margin-top: 18px;
  justify-content: center;
}
</style>
