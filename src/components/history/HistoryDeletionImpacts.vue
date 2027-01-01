<script setup lang="ts" generic="DeleteId extends string | number">
import { computed } from 'vue'
import type { HistoryDeletionImpact, HistoryDeletionPreview } from '@/types/result/historyDeletion'
import { pdfReportVersionLabel } from '@/utils/change/pdfReport'
import { historyRecordMetadata } from '@/utils/history/historyRecord'
import { AREA_UNIT_LABELS } from '@/utils/result/areaUnits'
import { vectorFormatLabels } from '@/utils/result/vectorExport'
import type { HistoryListRow } from './HistoryListPanel.vue'

const { preview, rows } = defineProps<{
  preview: HistoryDeletionPreview<DeleteId>
  rows: HistoryListRow<DeleteId>[]
}>()

const kindLabels = {
  pdf_report: 'PDF 报告',
  change_zip: 'ZIP 打包',
  vector_export: '矢量导出',
  binary_repair: '二值成果修复',
  binary_raster: '二值成果栅格',
  change_mapping: '分类制图',
  result_artifact: '结果文件',
  original_image: '原始影像',
  classification_source: '共享识别成果',
} satisfies Record<HistoryDeletionImpact<DeleteId>['kind'], string>
const actionLabels = {
  delete: '删除',
  stop: '停止',
  keep: '保留',
} satisfies Record<HistoryDeletionImpact<DeleteId>['action'], string>
const artifactLabels = new Map([
  ['transition.tif', '转移栅格'],
  ['visualization.png', '结果预览图'],
  ['legend.json', '图例'],
])
const dateFormat = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'medium' })

function describe(impact: HistoryDeletionImpact<DeleteId>): string {
  const timestamp = impact.generated_at ?? impact.created_at
  const id = typeof impact.id === 'number' ? `#${impact.id}` : undefined
  const version = impact.kind === 'pdf_report' && typeof impact.id === 'number' && impact.operation != null
    ? pdfReportVersionLabel({ operation: impact.operation, id: impact.id })
    : id
  const kind = impact.kind === 'result_artifact' && impact.name != null
    ? artifactLabels.get(impact.name) ?? impact.name
    : kindLabels[impact.kind]
  return [
    kind,
    impact.unit == null ? undefined : AREA_UNIT_LABELS[impact.unit],
    impact.format == null ? undefined : vectorFormatLabels[impact.format],
    version,
    timestamp == null ? undefined : dateFormat.format(new Date(timestamp)),
  ].filter(Boolean).join(' · ')
}

const counts = computed(() => {
  const reports = { delete: 0, stop: 0 }
  const others = { delete: 0, stop: 0 }
  for (const { kind, action } of preview.impacts) {
    if (action === 'keep') continue
    const totals = kind === 'pdf_report' ? reports : others
    totals[action] += 1
  }
  return { reports, others }
})
const hasReportImpact = computed(() => counts.value.reports.delete > 0 || counts.value.reports.stop > 0)

const sources = computed(() => {
  const byResult = new Map<DeleteId, HistoryDeletionImpact<DeleteId>[]>()
  for (const impact of preview.impacts) {
    const entries = byResult.get(impact.result_id)
    if (entries === undefined) byResult.set(impact.result_id, [impact])
    else entries.push(impact)
  }
  return rows.flatMap(row => {
    if (row.deleteId === null || !preview.deletable_ids.includes(row.deleteId)) return []
    const descriptions = new Map<string, number>()
    for (const entry of byResult.get(row.deleteId) ?? []) {
      const description = `${actionLabels[entry.action]} ${describe(entry)}`
      descriptions.set(description, (descriptions.get(description) ?? 0) + 1)
    }
    return [{ row, descriptions }]
  })
})
</script>

<template>
  <p
    v-if="hasReportImpact"
    class="impact-summary"
  >
    将删除 {{ counts.reports.delete }} 份 PDF 报告，停止 {{ counts.reports.stop }} 项 PDF 生成。
  </p>
  <p
    v-if="counts.others.stop > 0 || counts.others.delete > 0"
    class="impact-summary"
  >
    {{ hasReportImpact ? '另将' : '将' }}停止 {{ counts.others.stop }} 项工作，删除 {{ counts.others.delete }} 项附属成果。
  </p>
  <section
    v-for="{ row, descriptions } in sources"
    :key="row.id"
    class="deletion-source"
  >
    <h3>{{ row.title }}</h3>
    <p>{{ row.subtitle }}</p>
    <p>{{ historyRecordMetadata(row.id, row.completedAt) }}</p>
    <ul v-if="descriptions.size > 0">
      <li
        v-for="[description, count] in descriptions"
        :key="description"
      >
        {{ description }}<template v-if="count > 1">
          （{{ count }} 项）
        </template>
      </li>
    </ul>
  </section>
</template>

<style scoped>
.deletion-source {
  padding: 10px 0;
  border-top: 1px solid #e5eaf1;
  overflow-wrap: anywhere;
}

h3 {
  margin: 0;
  font-size: 15px;
}

p {
  margin: 3px 0 0;
  color: #475467;
}

.impact-summary {
  margin-bottom: 10px;
}

ul {
  margin: 8px 0 0;
  padding-inline-start: 1.25em;
}
</style>
