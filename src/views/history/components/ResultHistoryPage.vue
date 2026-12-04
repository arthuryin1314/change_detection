<script setup lang="ts">
import type { AreaUnit } from '@/utils/areaUnits'
import { AREA_UNIT_LABELS } from '@/utils/areaUnits'
import type {
  HistoryDetailStatus,
  HistoryListStatus,
} from '@/views/history/resultHistorySession'
import HistoryListPanel, { type HistoryListRow } from './HistoryListPanel.vue'

defineProps<{
  eyebrow: string
  title: string
  subtitle: string
  backLabel: string
  rows: HistoryListRow[]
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
  hideUnit?: boolean
}>()

const emit = defineEmits<{
  back: []
  open: [id: string | number]
  pageChange: [page: number]
  retryList: []
  refreshDetail: []
}>()

const unitOptions: AreaUnit[] = ['ha', 'm2', 'km2']
const selectedUnit = defineModel<AreaUnit>('unit', { required: true })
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
        <label v-if="!hideUnit">
          <span>显示单位</span>
          <el-select v-model="selectedUnit">
            <el-option
              v-for="option in unitOptions"
              :key="option"
              :label="AREA_UNIT_LABELS[option]"
              :value="option"
            />
          </el-select>
        </label>
        <el-button @click="emit('back')">
          {{ backLabel }}
        </el-button>
      </div>
    </header>

    <div class="history-grid">
      <HistoryListPanel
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
  </main>
</template>

<style scoped>
.history-page {
  min-height: calc(100vh - 90px);
  padding: 24px;
  background:
    radial-gradient(circle at 92% 0, rgba(37, 99, 235, 0.09), transparent 28%),
    #f3f6fa;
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

.header-actions label {
  display: grid;
  gap: 5px;
  color: #475467;
  font-size: 12px;
  font-weight: 700;
}

.header-actions .el-select {
  width: 130px;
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
