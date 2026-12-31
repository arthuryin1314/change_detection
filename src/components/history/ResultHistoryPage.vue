<script setup lang="ts" generic="DeleteId extends string | number, Preview extends HistoryDeletionPreview<DeleteId>">
import { computed, h, onBeforeUnmount, shallowRef, watch } from 'vue'
import { ElMessage } from 'element-plus'
import type { HistoryDeletionConfirmation, HistoryDeletionPreview } from '@/types/result/historyDeletion'
import { getRequestError } from '@/utils/http/apiError'
import AreaUnitSelect from '@/components/result/AreaUnitSelect.vue'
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
  previewDeletion: (ids: DeleteId[]) => Promise<Preview>
  confirmDeletion: (token: string) => Promise<HistoryDeletionConfirmation<DeleteId>>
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
  'deletion-impact'?(props: { preview: Preview }): unknown
}>()

const emit = defineEmits<{
  back: []
  open: [id: string | number]
  pageChange: [page: number]
  retryList: []
  refreshDetail: []
  deletionCompleted: [deletedIds: DeleteId[]]
}>()

const checkedIds = shallowRef<DeleteId[]>([])
const deletionDialog = shallowRef<
  | { status: 'closed' | 'loading' | 'stale' }
  | { status: 'error'; message: string }
  | { status: 'preview' | 'confirming'; data: Preview; labels: Map<DeleteId, string> }
>({ status: 'closed' })
const review = computed(() => {
  const dialog = deletionDialog.value
  return dialog.status === 'preview' || dialog.status === 'confirming' ? dialog : null
})
const referencedCount = computed(() => review.value === null ? 0
  : review.value.data.excluded.filter(item => item.reason === 'REFERENCED').length)
const confirming = computed(() => deletionDialog.value.status === 'confirming')
const closeLabel = computed(() => deletionDialog.value.status === 'loading'
  || (review.value !== null && review.value.data.confirmation_token !== null) ? '取消' : '关闭')
let deletionRevision = 0

function closeDeletionDialog(): void {
  if (deletionDialog.value.status === 'confirming') return
  deletionRevision += 1
  deletionDialog.value = { status: 'closed' }
}

watch([() => props.page, () => props.filterKey, () => props.listStatus], () => {
  checkedIds.value = []
  closeDeletionDialog()
})
onBeforeUnmount(() => { deletionRevision += 1 })

async function requestDeletionPreview(): Promise<void> {
  const { status } = deletionDialog.value
  if (props.listStatus !== 'ready' || (status !== 'closed' && status !== 'stale')) return
  const labels = new Map<DeleteId, string>()
  for (const row of props.rows) {
    if (row.deleteId !== null && checkedIds.value.includes(row.deleteId)) {
      labels.set(row.deleteId, row.title)
    }
  }
  if (labels.size === 0) return
  const revision = ++deletionRevision
  deletionDialog.value = { status: 'loading' }
  try {
    const data = await props.previewDeletion([...labels.keys()])
    if (revision !== deletionRevision) return
    deletionDialog.value = { status: 'preview', data, labels }
  } catch (error) {
    if (revision !== deletionRevision) return
    const failure = getRequestError(error, '暂时无法检查所选记录')
    if (failure.notified || failure.kind === 'cancelled') {
      deletionDialog.value = { status: 'closed' }
      return
    }
    const message = failure.kind === 'session-expired' || failure.kind === 'business' || failure.kind === 'server'
      ? `${failure.message.replace(/[。！]$/, '')}。尚未删除任何记录。`
      : failure.kind === 'network'
        ? '网络连接中断，尚未删除任何记录。请恢复网络，关闭窗口后再点“查看可删除的记录”。'
        : '暂时无法检查所选记录，尚未删除任何记录。请关闭窗口后再点“查看可删除的记录”。'
    deletionDialog.value = { status: 'error', message }
  }
}

async function submitDeletion(): Promise<void> {
  const preview = deletionDialog.value
  if (preview.status !== 'preview' || preview.data.confirmation_token === null) return
  const revision = ++deletionRevision
  deletionDialog.value = { ...preview, status: 'confirming' }
  try {
    const data = await props.confirmDeletion(preview.data.confirmation_token)
    if (revision !== deletionRevision) return
    if ('previewChanged' in data) {
      deletionDialog.value = { status: 'stale' }
      return
    }
    checkedIds.value = []
    deletionDialog.value = { status: 'closed' }
    emit('deletionCompleted', data.deleted_ids)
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
        h(HistoryDeletionReasons, { entries: data.skipped, labels: preview.labels }),
      ]),
      duration: 10000,
      showClose: true,
    })
  } catch (error) {
    if (revision !== deletionRevision) return
    const failure = getRequestError(error, '暂时无法确认删除结果')
    if (failure.notified || failure.kind === 'cancelled') {
      deletionDialog.value = { status: 'closed' }
      return
    }
    const unknown = ['network', 'timeout', 'gateway', 'server', 'invalid-response', 'unknown'].includes(failure.kind)
    const reason = failure.kind === 'server' ? `${failure.message.replace(/[。！]$/, '')}。` : ''
    deletionDialog.value = {
      status: 'error',
      message: unknown
        ? `${reason}暂时无法确认哪些记录已删除。请关闭窗口，刷新历史页面核对，先不要重复删除。`
        : failure.message,
    }
  }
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
      width="min(560px, 92vw)"
      :show-close="!confirming"
      :close-on-click-modal="false"
      :close-on-press-escape="!confirming"
      :before-close="closeDeletionDialog"
    >
      <p
        v-if="deletionDialog.status === 'loading'"
        role="status"
      >
        正在检查所选记录…
      </p>
      <p
        v-else-if="deletionDialog.status === 'stale'"
        role="alert"
      >
        删除影响范围已变化。尚未删除任何记录，请重新核对后再确认。
      </p>
      <p
        v-else-if="deletionDialog.status === 'error'"
        role="alert"
      >
        {{ deletionDialog.message }}
      </p>
      <template v-else-if="review !== null">
        <p>已选 {{ review.labels.size }} 条，可删除 {{ review.data.deletable_ids.length }} 条。</p>
        <p v-if="review.data.excluded.length > 0">
          有 {{ review.data.excluded.length }} 条不能删除<span v-if="referencedCount > 0">，其中 {{ referencedCount }} 条仍用于分类对比</span>。请查看下方明细。
        </p>
        <p v-if="!confirming">
          确认前不会删除任何记录。
        </p>
        <slot
          name="deletion-impact"
          :preview="review.data"
        />
        <template v-if="review.data.deletable_ids.length > 0">
          <ul>
            <li
              v-for="id in review.data.deletable_ids"
              :key="id"
            >
              {{ review.labels.get(id) }}
            </li>
          </ul>
          <p>删除后无法恢复。</p>
        </template>
        <HistoryDeletionReasons
          v-if="review.data.excluded.length > 0"
          :entries="review.data.excluded"
          :labels="review.labels"
        />
      </template>
      <template #footer>
        <el-button
          :disabled="confirming"
          @click="closeDeletionDialog"
        >
          {{ closeLabel }}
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
          :disabled="confirming"
          :loading="confirming"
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
