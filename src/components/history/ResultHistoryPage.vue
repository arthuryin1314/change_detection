<script setup lang="ts" generic="DeleteId extends string | number">
import { computed, h, shallowRef, watch } from 'vue'
import { ElMessage } from 'element-plus'
import type { HistoryDeletionConfirmation, HistoryDeletionPreview } from '@/types/result/historyDeletion'
import AreaUnitSelect from '@/components/result/AreaUnitSelect.vue'
import { previewChangedMessage, useHistoryDeletion } from '@/composables/history/useHistoryDeletion'
import { useUsersStore } from '@/stores/users'
import { historyRecordMetadata } from '@/utils/history/historyRecord'
import type {
  HistoryDetailStatus,
  HistoryListStatus,
} from '@/composables/history/resultHistorySession'
import HistoryDeletionReasons from './HistoryDeletionReasons.vue'
import HistoryListPanel, { type HistoryListRow } from './HistoryListPanel.vue'

const props = defineProps<{
  eyebrow: string
  title: string
  subtitle: string
  backLabel: string
  rows: HistoryListRow<DeleteId>[]
  previewDeletion: (ids: DeleteId[]) => Promise<HistoryDeletionPreview<DeleteId>>
  confirmDeletion: (token: string, ids: DeleteId[]) => Promise<HistoryDeletionConfirmation<DeleteId>>
  total: number
  page: number
  pageSize: number
  selectedId: string | number | null
  listStatus: HistoryListStatus
  listError: string | null
  detailStatus: HistoryDetailStatus
  detailError: string | null
  detailErrorFallback: string
  emptyDescription: string
  filterKey?: string
}>()

defineSlots<{
  default?(): unknown
  'header-actions'?(): unknown
  'deletion-impact'(props: { preview: HistoryDeletionPreview<DeleteId> }): unknown
}>()

const emit = defineEmits<{
  back: []
  open: [id: string | number]
  pageChange: [page: number]
  retryList: []
  refreshDetail: []
  deletionCompleted: [unavailableIds: DeleteId[]]
}>()

const checkedIds = shallowRef<DeleteId[]>([])
const {
  dialog: deletionDialog, review, busy, close: closeDeletionDialog, load, submit: submitDeletion,
  recheck: retryDeletionCheck, reset,
} = useHistoryDeletion({
  preview: props.previewDeletion,
  confirm: props.confirmDeletion,
  onUnavailable(ids) {
    checkedIds.value = []
    emit('deletionCompleted', ids)
  },
  onCompleted(data, labels, unavailableIds) {
    checkedIds.value = []
    emit('deletionCompleted', [...unavailableIds, ...data.deleted_ids])
    const message = `已删除 ${data.deleted_ids.length} 条`
    if (data.skipped.length === 0) {
      ElMessage({ type: 'success', message: `${message}。` })
      return
    }
    ElMessage({
      type: 'warning',
      message: h('div', {
        style: { maxWidth: 'min(520px, 70vw)', maxHeight: '45vh', overflowY: 'auto', lineHeight: 1.5 },
      }, [
        h('div', `${message}，另有 ${data.skipped.length} 条未删除。原因见下方列表。`),
        h(HistoryDeletionReasons, { entries: data.skipped, labels }),
      ]),
      duration: 10000,
      showClose: true,
    })
  },
  notifyUnavailable(count) {
    ElMessage({ type: 'info', message: `已核对，${count} 条记录已不可用。` })
  },
})
const users = useUsersStore()
const referencedCount = computed(() => review.value?.data.excluded.filter(item => item.reason === 'REFERENCED').length ?? 0)
const closeLabel = computed(() => deletionDialog.value.status === 'loading'
  || (review.value !== null && review.value.data.confirmation_token !== null) ? '取消' : '关闭')

watch([() => props.page, () => props.filterKey, () => props.listStatus, () => users.sessionVersion], () => {
  checkedIds.value = []
  reset()
}, { flush: 'sync' })

function requestDeletionPreview(): void {
  if (props.listStatus !== 'ready') return
  const labels = new Map<DeleteId, string>()
  for (const row of props.rows) {
    if (row.deleteId !== null && checkedIds.value.includes(row.deleteId)) {
      labels.set(row.deleteId, `${row.title} · ${historyRecordMetadata(row.id, row.completedAt)}`)
    }
  }
  if (labels.size > 0) void load(labels)
}
</script>

<template>
  <main class="history-page">
    <header class="history-header">
      <div>
        <p class="eyebrow">
          {{ eyebrow }}
        </p>
        <h1>{{ title }}</h1>
        <p class="subtitle">
          {{ subtitle }}
        </p>
      </div>
      <div class="header-actions">
        <slot name="header-actions" />
        <AreaUnitSelect />
        <el-button @click="emit('back')">
          {{ backLabel }}
        </el-button>
      </div>
    </header>

    <div class="history-grid">
      <HistoryListPanel
        v-model:checked-ids="checkedIds"
        :rows="rows"
        :total="total"
        :page="page"
        :page-size="pageSize"
        :selected-id="selectedId"
        :status="listStatus"
        :error="listError"
        @open="emit('open', $event)"
        @page-change="emit('pageChange', $event)"
        @retry="emit('retryList')"
        @preview-deletion="requestDeletionPreview"
      />

      <section class="detail-shell">
        <slot v-if="detailStatus === 'ready'" />
        <div
          v-else
          v-loading="detailStatus === 'loading'"
          class="detail-state"
        >
          <el-alert
            v-if="detailStatus === 'error'"
            class="detail-error"
            :title="detailError || detailErrorFallback"
            type="error"
            :closable="false"
            show-icon
          >
            <template #default>
              <el-button
                text
                type="primary"
                @click="emit('refreshDetail')"
              >
                重新加载
              </el-button>
            </template>
          </el-alert>
          <el-empty
            v-else-if="detailStatus === 'idle'"
            :description="emptyDescription"
          />
        </div>
      </section>
    </div>

    <el-dialog
      v-if="deletionDialog.status !== 'closed'"
      :model-value="true"
      title="查看可删除的记录"
      width="min(680px, 92vw)"
      :show-close="!busy"
      :close-on-click-modal="false"
      :close-on-press-escape="!busy"
      :before-close="closeDeletionDialog"
    >
      <p
        v-if="deletionDialog.status === 'loading'"
        role="status"
      >
        正在检查所选记录…
      </p>
      <p
        v-else-if="deletionDialog.status === 'checking'"
        role="status"
      >
        正在核对删除结果…
      </p>
      <p
        v-else-if="deletionDialog.status === 'unconfirmed'"
        role="alert"
      >
        暂时无法核对删除结果。请恢复连接后点击“核对删除结果”。
      </p>
      <p
        v-else-if="deletionDialog.status === 'stale'"
        role="alert"
      >
        {{ previewChangedMessage }}
      </p>
      <p
        v-else-if="deletionDialog.status === 'error'"
        role="alert"
      >
        {{ deletionDialog.message }}
      </p>
      <template v-else-if="review !== null">
        <p
          v-if="review.notice"
          role="alert"
        >
          {{ review.notice }}
        </p>
        <p>已选 {{ review.labels.size }} 条，可删除 {{ review.data.deletable_ids.length }} 条。</p>
        <p v-if="review.data.excluded.length > 0">
          有 {{ review.data.excluded.length }} 条不能删除<span v-if="referencedCount > 0">，其中 {{ referencedCount }} 条仍用于分类对比</span>。请查看下方明细。
        </p>
        <p v-if="deletionDialog.status === 'preview' && review.notice === undefined">
          确认前不会删除任何记录。
        </p>
        <div class="deletion-impacts">
          <slot
            name="deletion-impact"
            :preview="review.data"
          />
          <HistoryDeletionReasons
            v-if="review.data.excluded.length > 0"
            :entries="review.data.excluded"
            :labels="review.labels"
          />
        </div>
        <template v-if="review.data.deletable_ids.length > 0">
          <p>删除后无法恢复。</p>
        </template>
      </template>
      <template #footer>
        <el-button
          :disabled="busy"
          @click="closeDeletionDialog"
        >
          {{ closeLabel }}
        </el-button>
        <el-button
          v-if="deletionDialog.status === 'unconfirmed'"
          type="primary"
          @click="retryDeletionCheck"
        >
          核对删除结果
        </el-button>
        <el-button
          v-if="deletionDialog.status === 'stale'"
          type="primary"
          @click="requestDeletionPreview"
        >
          重新核对删除范围
        </el-button>
        <el-button
          v-if="review !== null && review.data.confirmation_token !== null"
          type="danger"
          :disabled="busy"
          :loading="busy"
          @click="submitDeletion"
        >
          确认删除 {{ review.data.deletable_ids.length }} 条
        </el-button>
      </template>
    </el-dialog>
  </main>
</template>

<style scoped>
.history-page {
  min-height: calc(100vh - 90px);
  padding: 24px;
  background: radial-gradient(circle at 92% 0, rgba(37, 99, 235, 0.09), transparent 28%), #f3f6fa;
}

.history-header {
  display: flex;
  max-width: 1500px;
  margin: 0 auto 20px;
  align-items: flex-end;
  justify-content: space-between;
  gap: 20px;
}

.history-header h1,
.history-header p {
  margin: 0;
}

.history-header h1 {
  margin-top: 5px;
  color: #172033;
  font-size: 28px;
}

.history-header .subtitle {
  margin-top: 6px;
  color: #667085;
}

.history-header .eyebrow {
  color: #2563eb;
  font-size: 12px;
  font-weight: 800;
  letter-spacing: 0.15em;
}

.header-actions {
  display: flex;
  align-items: flex-end;
  gap: 10px;
  flex-wrap: wrap;
}

.history-grid {
  display: grid;
  max-width: 1500px;
  margin: 0 auto;
  grid-template-columns: minmax(290px, 380px) minmax(0, 1fr);
  gap: 18px;
}

.detail-shell {
  min-width: 0;
  padding: 20px;
  border: 1px solid #dbe3ee;
  border-radius: 16px;
  background: #fff;
  box-shadow: 0 12px 32px rgba(15, 23, 42, 0.07);
}

.detail-state {
  display: grid;
  min-height: 420px;
  place-items: center;
}

.detail-error {
  width: min(520px, 100%);
}

.detail-error .el-button {
  margin-top: 8px;
}

.deletion-impacts {
  max-height: 40vh;
  overflow-y: auto;
}

@media (max-width: 1000px) {
  .history-grid {
    grid-template-columns: 1fr;
  }
}

@media (max-width: 680px) {
  .history-page {
    padding: 14px;
  }

  .history-header {
    align-items: stretch;
    flex-direction: column;
  }

  .header-actions {
    justify-content: space-between;
  }
}
</style>
