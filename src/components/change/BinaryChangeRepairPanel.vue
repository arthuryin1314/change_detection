<script setup lang="ts">
import { computed, shallowRef, watch } from 'vue'
import { useBinaryChangeRepair } from '@/composables/change/useBinaryChangeRepair'
import type { BinaryChangeResult } from '@/types/change/binary'
import { getPublicErrorMessage } from '@/utils/http/apiError'

const { result, checking } = defineProps<{ result: BinaryChangeResult; checking: boolean }>()
const emit = defineEmits<{ 'result-changed': [historyUnavailable?: true] }>()
const confirming = shallowRef(false)
const { repair, active, pending, canResubmit, unavailable, submitting, error, submit, refresh, manualQuerying } = useBinaryChangeRepair(
  result.task_id,
  () => result.repair ?? null,
  historyUnavailable => emit('result-changed', historyUnavailable),
)
const confirmedDamage = computed(() => result.raster_status === 'missing' || result.raster_status === 'corrupt')
const canRepair = computed(() => confirmedDamage.value && result.repair_allowed === true
  && !active.value && !unavailable.value && !submitting.value && (!pending.value || canResubmit.value))
const failureReason = computed(() => getPublicErrorMessage(repair.value?.failure?.message))
const unavailableReason = computed(() => getPublicErrorMessage(result.repair_unavailable_reason))
const statusLabels = {
  QUEUED: '修复排队中',
  STOPPING: '正在停止修复',
  STOPPED: '修复已停止，已保存的结果仍可查看。',
  CANCELLED: '修复已取消，已保存的结果仍可查看。',
  TIMEOUT: '修复超时，已保存的结果仍可查看。',
}
const statusText = computed(() => {
  const current = repair.value
  if (current === null) return null
  if (current.status === 'RUNNING') {
    if (current.execution_stage === 'PREPARING') return '正在准备原图和原模型版本'
    if (current.execution_stage === 'INFERENCING') return '正在用原条件重新推理'
    if (current.execution_stage === 'RECOVERING') return '正在核对修复进度'
    return '正在修复'
  }
  if (current.status === 'SUCCEEDED') {
    return result.raster_status === 'available' ? '修复成功，已补回受损文件。' : '上次修复成功，本次检查发现文件仍不可用。'
  }
  if (current.status === 'FAILED') {
    return result.raster_status === 'available'
      ? '上次修复失败。当前变化图已可使用。'
      : '上次修复失败，已保存的结果仍可查看。'
  }
  return statusLabels[current.status]
})

watch([canRepair, () => checking], ([available, loading]) => {
  if (!available || loading) confirming.value = false
})

async function confirmRepair(): Promise<void> {
  if (!confirming.value || !canRepair.value || checking) return
  confirming.value = false
  await submit()
}
</script>

<template>
  <section
    v-if="result.raster_status !== 'available' || repair !== null || pending || error !== null"
    class="repair-panel"
    aria-label="二值检测成果核对与修复"
  >
    <template v-if="result.raster_status !== 'available'">
      <p role="alert">
        {{ result.raster_message }}。变化图、GeoTIFF 下载和生成 PDF 报告暂不可用。
      </p>
      <p>已保存的任务资料和统计仍可查看，仍有效的矢量成品可以下载。</p>
    </template>
    <p
      v-if="statusText !== null"
      role="status"
    >
      {{ statusText }}
      <template v-if="active">
        可离开本页，在消息与任务中心查看进度。
      </template>
    </p>
    <p
      v-if="failureReason !== undefined"
      role="alert"
    >
      {{ failureReason }}
    </p>
    <p
      v-if="submitting || pending"
      role="status"
    >
      正在核对这次修复是否已受理。
    </p>
    <p
      v-if="error !== null"
      role="alert"
    >
      {{ error }}
    </p>
    <el-button
      v-if="(active || pending) && !submitting && !unavailable"
      :loading="manualQuerying"
      @click="refresh"
    >
      {{ active ? '查询修复进度' : '查询修复受理情况' }}
    </el-button>
    <template v-if="confirmedDamage && !active && !submitting && !pending">
      <p v-if="result.repair_allowed">
        可用原影像、原模型版本和原参数重新计算。核实与原结果一致后才补回受损文件。
      </p>
      <p v-else>
        {{ unavailableReason ?? '暂不满足使用原版本修复的条件。请点“重新检查”核对。' }}
      </p>
      <p v-if="result.current_model != null">
        如需使用当前版本 {{ result.current_model.name }} · {{ result.current_model.version }}（阈值 {{ result.current_model.threshold }}），
        请在 <RouterLink :to="{ name: 'BinaryChange' }">
          二值变化检测
        </RouterLink> 中选择影像和模型，另行提交检测。
      </p>
      <p>保留这条历史可继续查看原统计，按相同条件提交时会回到这条记录。删除后可按相同条件重新检测。原记录、统计和关联成品将无法再查看。</p>
    </template>
    <el-button
      v-if="canRepair"
      type="primary"
      :disabled="checking"
      @click="confirming = true"
    >
      {{ canResubmit ? '再次确认修复' : '使用原版本修复' }}
    </el-button>
  </section>
  <el-dialog
    v-if="confirming"
    v-model="confirming"
    title="确认使用原版本修复"
    width="min(540px, calc(100vw - 24px))"
    append-to-body
  >
    <p>系统将按原顺序使用“{{ result.source.before.name }}”和“{{ result.source.after.name }}”及其原有效范围重新推理。</p>
    <p>原模型 {{ result.source.model.name }} · {{ result.source.model.version }}，判定阈值 {{ result.source.model.threshold }}。</p>
    <p>确认修复后会占用计算资源。只有核实新文件与原结果一致才补回受损文件。期间可继续查看已保存的资料和统计。</p>
    <template #footer>
      <el-button @click="confirming = false">
        取消
      </el-button>
      <el-button
        type="primary"
        :disabled="!canRepair || checking"
        @click="confirmRepair"
      >
        确认修复
      </el-button>
    </template>
  </el-dialog>
</template>

<style scoped>
.repair-panel {
  margin-block: 16px;
  padding: 12px 16px;
  border: 1px solid #dbe3ee;
  border-radius: 8px;
  background: #f8fafc;
}

.repair-panel p {
  margin: 0 0 8px;
  line-height: 1.55;
}

.repair-panel p:last-child {
  margin-bottom: 0;
}
</style>
