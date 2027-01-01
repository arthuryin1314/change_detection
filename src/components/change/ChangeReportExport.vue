<script setup lang="ts">
import { computed, onBeforeUnmount, shallowRef, watch } from 'vue'
import { pdfReportApi } from '@/api/change/pdfReport'
import { usePdfReport } from '@/composables/report/usePdfReport'
import { useTaskCenterStore } from '@/stores/taskCenter'
import { useUsersStore } from '@/stores/users'
import type { PdfReportQuery, PdfReportVersionChange } from '@/types/change/pdfReport'
import { pdfReportPhase, pdfReportVersionLabel } from '@/utils/change/pdfReport'
import { AREA_UNIT_LABELS } from '@/utils/result/areaUnits'
import { taskTime } from '@/utils/task/display'

const { query, reportId = undefined, submitOnOpen = false } = defineProps<{
  query: PdfReportQuery
  reportId?: number
  submitOnOpen?: boolean
}>()
const center = useTaskCenterStore()
const users = useUsersStore()
const report = usePdfReport(pdfReportApi)
const { item, versions, error, loading, action, canSubmit, canUpdate, canRebuild, canRead, previewUrl } = report
const confirmation = shallowRef<PdfReportVersionChange | null>(null)
const baseVersion = computed(() => versions.value.find(version => version.id === item.value?.base_export_id))
const versionOptions = computed(() => versions.value.map(version => {
  const { id, generated_at: generatedAt, status } = version
  const state = status === 'ready' ? '' : ` · ${pdfReportPhase({ ...version, reason: null })}`
  const time = generatedAt === null ? '' : ` · ${taskTime(generatedAt)}`
  return { id, label: `${pdfReportVersionLabel(version)}${time}${state}` }
}))
const confirmationCurrent = computed(() => confirmation.value?.operation !== 'update'
  || confirmation.value.materials_revision === item.value?.materials_revision)
let initialLookup = true

watch(
  [() => query.source, () => query.result_id, () => query.unit, () => reportId, () => users.sessionVersion],
  async ([source, resultId, unit, id], _, onCleanup) => {
    const submitRequested = initialLookup && submitOnOpen
    initialLookup = false
    confirmation.value = null
    if (!users.token) {
      report.close()
      return
    }
    let current = true
    onCleanup(() => { current = false })
    await report.open({ source, result_id: resultId, unit }, id)
    if (current && submitRequested && item.value === null && canSubmit.value) await submit()
  },
  { immediate: true },
)
onBeforeUnmount(report.close)

function selectVersion(id: number): void {
  confirmation.value = null
  report.select(id)
}

function confirm(operation: PdfReportVersionChange['operation']): void {
  const current = item.value
  if (current === null) return
  if (operation === 'update' && canUpdate.value && current.materials_revision !== null) {
    confirmation.value = { operation, base_export_id: current.id, materials_revision: current.materials_revision }
  } else if (operation === 'rebuild' && canRebuild.value) {
    confirmation.value = { operation, base_export_id: current.id }
  }
}

function submitConfirmed(): void {
  const change = confirmation.value
  if (change === null || !confirmationCurrent.value) return
  if (change.operation === 'update' ? !canUpdate.value : !canRebuild.value) return
  confirmation.value = null
  void submit(change)
}

async function submit(change?: PdfReportVersionChange): Promise<void> {
  const session = users.sessionVersion
  const accepted = await report.submit(change)
  if (accepted !== null && session === users.sessionVersion) center.checkTask(accepted.task_id)
}
</script>

<template>
  <section class="pdf-export">
    <p v-if="reportId !== undefined">
      面积单位 {{ AREA_UNIT_LABELS[query.unit] }}
    </p>
    <label
      v-if="versionOptions.length > 1"
      class="pdf-version-picker"
    >
      报告版本
      <el-select
        :model-value="item?.id"
        :disabled="action !== null"
        aria-label="报告版本"
        @update:model-value="selectVersion"
      >
        <el-option
          v-for="version in versionOptions"
          :key="version.id"
          :label="version.label"
          :value="version.id"
        />
      </el-select>
    </label>
    <p
      v-if="loading && item === null"
      role="status"
    >
      正在查询 PDF 报告…
    </p>
    <el-alert
      v-if="error !== null"
      :title="error"
      type="warning"
      :closable="false"
    />
    <p
      v-if="action === 'submit'"
      role="status"
    >
      正在提交导出，请等待确认。
    </p>
    <template v-if="item !== null">
      <p v-if="versionOptions.length === 1">
        <strong>{{ pdfReportVersionLabel(item) }}</strong>
      </p>
      <p v-if="baseVersion !== undefined">
        源报告 {{ pdfReportVersionLabel(baseVersion) }}
      </p>
      <template v-if="item.status === 'queued' || item.status === 'running'">
        <p role="status">
          PDF 正在导出 · {{ pdfReportPhase(item) }}
        </p>
        <el-progress :percentage="item.progress" />
        <p>任务已受理，可以离开此页。可在检测历史或消息与任务中心查看。</p>
      </template>
      <p v-else>
        {{ item.can_rebuild ? 'PDF 文件缺失或损坏。' : pdfReportPhase(item) }}
      </p>
      <dl
        v-if="item.generated_at !== null || item.expires_at !== null"
        class="pdf-times"
      >
        <template v-if="item.generated_at !== null">
          <dt>{{ item.operation === 'rebuild' ? '重建生成时间' : '生成时间' }}</dt>
          <dd><time :datetime="item.generated_at">{{ taskTime(item.generated_at) }}</time></dd>
        </template>
        <template v-if="item.expires_at !== null">
          <dt>到期时间</dt>
          <dd><time :datetime="item.expires_at">{{ taskTime(item.expires_at) }}</time></dd>
        </template>
      </dl>
      <div
        v-if="item.material_changes.length"
        class="pdf-changes"
      >
        <strong>影像资料已修改</strong>
        <p>以下为此版本使用的原值与当前值。</p>
        <ul>
          <li
            v-for="change in item.material_changes"
            :key="`${change.period}:${change.field}`"
          >
            {{ change.period === 'before' ? '前期' : '后期' }}{{ change.label }}：{{ change.before ?? '未填写' }} → {{ change.after ?? '未填写' }}
          </li>
        </ul>
      </div>
      <p v-if="item.status === 'expired'">
        文件有效期为 24 小时。重新导出会沿用已固定的影像资料。
      </p>
    </template>
    <p
      v-else-if="!loading && error === null"
    >
      此单位还没有已导出的报告。报告导出后可在 24 小时内下载。
    </p>
    <div class="pdf-actions">
      <el-button
        v-if="confirmation === null && (canSubmit || action === 'submit')"
        type="primary"
        :loading="action === 'submit'"
        @click="submit()"
      >
        {{ item?.status === 'expired' ? '重新导出 PDF' : item?.status === 'failed' ? '重试导出 PDF' : '导出 PDF' }}
      </el-button>
      <template v-if="item?.status === 'ready'">
        <el-button
          :disabled="!canRead && action !== 'preview'"
          :loading="action === 'preview'"
          type="primary"
          @click="report.read('preview')"
        >
          预览 PDF
        </el-button>
        <el-button
          :disabled="!canRead && action !== 'download'"
          :loading="action === 'download'"
          @click="report.read('download')"
        >
          下载 PDF
        </el-button>
      </template>
      <el-button
        v-if="item !== null && item.materials_revision !== null && confirmation === null"
        :disabled="!canUpdate"
        @click="confirm('update')"
      >
        另存更新版
      </el-button>
      <el-button
        v-if="item?.can_rebuild && confirmation === null"
        :disabled="!canRebuild"
        @click="confirm('rebuild')"
      >
        按原资料重建
      </el-button>
      <el-button
        v-if="error !== null"
        :disabled="action !== null"
        :loading="loading"
        @click="report.refresh()"
      >
        重新查询
      </el-button>
    </div>
    <section
      v-if="confirmation !== null && item !== null"
      class="pdf-confirmation"
      aria-label="确认生成报告"
    >
      <p v-if="!confirmationCurrent">
        影像资料在确认期间又有变化。请取消并查看最新差异，再确认。
      </p>
      <p v-else-if="confirmation.operation === 'update'">
        更新版将使用上面显示的当前资料，面积单位为{{ AREA_UNIT_LABELS[query.unit] }}。原版仍保留，已有相同版本时直接取用。
      </p>
      <p v-else>
        将使用 {{ pdfReportVersionLabel(item) }} 受理时固定的资料重建，报告将标注新的生成时间。
      </p>
      <div class="pdf-actions">
        <el-button @click="confirmation = null">
          取消
        </el-button>
        <el-button
          type="primary"
          :disabled="!confirmationCurrent || (confirmation.operation === 'update' ? !canUpdate : !canRebuild)"
          @click="submitConfirmed"
        >
          {{ confirmation.operation === 'update' ? '确认另存更新版' : '确认按原资料重建' }}
        </el-button>
      </div>
    </section>
    <el-dialog
      v-if="previewUrl !== null"
      :model-value="true"
      title="PDF 报告预览"
      width="min(1100px, 92vw)"
      append-to-body
      @update:model-value="report.closePreview"
    >
      <iframe
        class="pdf-frame"
        :src="previewUrl"
        title="PDF 报告预览"
      />
    </el-dialog>
  </section>
</template>

<style scoped>
.pdf-export {
  display: grid;
  gap: 12px;
  overflow-wrap: anywhere;
}

.pdf-export p {
  margin: 0;
}

.pdf-version-picker {
  display: grid;
  gap: 6px;
}

.pdf-times {
  display: grid;
  grid-template-columns: max-content 1fr;
  gap: 6px 12px;
  margin: 0;
}

.pdf-times dd {
  margin: 0;
}

.pdf-changes {
  padding: 10px 12px;
  border-radius: 6px;
  color: #724c16;
  background: #fff8ed;
}

.pdf-changes ul {
  margin-block: 6px 0;
  padding-inline-start: 20px;
}

.pdf-confirmation {
  display: grid;
  gap: 10px;
  padding: 10px 12px;
  border-radius: 6px;
  background: var(--el-fill-color-light);
}

.pdf-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.pdf-actions :deep(.el-button + .el-button) {
  margin-left: 0;
}

.pdf-frame {
  width: 100%;
  height: 70vh;
  border: 0;
}
</style>
