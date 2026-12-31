import type { ChangeMappingProgress, ChangeMappingStatus, ChangePeriodSnapshot, ChangeResultDetail, ChangeResultReference } from '@/types/change/classification'
import { getPublicErrorMessage } from '@/utils/http/apiError'
import { INFERENCE_QUEUE_LABEL, inferenceWaitLabel } from '@/utils/result/inferenceProgress'

interface PeriodFeedback {
  source?: string
  status: string
  failed: boolean
  reason?: string
}

export type ChangePeriodFeedback = Record<keyof ChangeResultReference['periods'], PeriodFeedback>

export const PERIOD_CLASSIFICATION_READY = '本期分类结果已就绪，两期对比还没完成。请查看下方的检测进度。'

export const changePhaseSteps = ['检查输入', '准备任务', '两期分类', '计算转移矩阵', '生成结果文件', '完成']

export const changeMappingLabels: Record<ChangeMappingStatus, string> = {
  NOT_STARTED: '制图尚未开始',
  RUNNING: '制图进行中',
  RECOVERY_PENDING: '制图待核对或接续',
  STOPPING: '正在停止制图',
  FAILED: '制图失败，待补图',
  STOPPED: '制图已停止，待补图',
  SUCCEEDED: '制图已完成',
  LEGACY_NO_MAP: '旧记录原本没有转移图',
  UNVERIFIED: '转移图资料暂未确认',
}

export function changeMappingLabel({ mapping_status: status, mapping_stage: stage }: ChangeMappingProgress): string | null {
  if (status == null) return null
  if (status === 'RUNNING' || status === 'RECOVERY_PENDING') {
    if (stage === 'QUEUED') return '制图排队中'
    if (stage === 'VERIFYING') return '正在核对转移图件'
  }
  return changeMappingLabels[status]
}

export function canPreviewChangeReport(mappingStatus: ChangeMappingProgress['mapping_status']): boolean {
  return changeReportUnavailableReason(mappingStatus) === null
}

export function canShowChangeMap(mappingStatus: ChangeMappingProgress['mapping_status']): boolean {
  return mappingStatus == null || mappingStatus === 'SUCCEEDED'
}

export function changeMappingInProgress(mappingStatus: ChangeMappingProgress['mapping_status']): boolean {
  return mappingStatus === 'NOT_STARTED' || mappingStatus === 'RUNNING' || mappingStatus === 'RECOVERY_PENDING'
    || mappingStatus === 'STOPPING'
}

export function changeReportUnavailableReason(mappingStatus: ChangeMappingProgress['mapping_status']): string | null {
  if (changeMappingInProgress(mappingStatus)) return '制图完成后可生成 PDF 报告。'
  if (mappingStatus === 'FAILED' || mappingStatus === 'STOPPED') return '请先重新生成变化转移图，再生成完整报告。'
  if (mappingStatus === 'UNVERIFIED') return '暂时无法确认转移图来源，核实后可生成 PDF 报告。'
  return null
}

export function changeVectorSubmissionUnavailableReason(
  result: Pick<ChangeResultDetail, 'mapping_status' | 'artifacts'>,
): string | null {
  const { mapping_status: status, artifacts } = result
  if (changeMappingInProgress(status)) return '制图完成后可生成新的矢量文件。'
  if ((status === 'FAILED' || status === 'STOPPED' || status === 'UNVERIFIED')
    && artifacts?.transition_geotiff?.filename !== 'transition.tif') {
    return '补齐转移栅格后可生成新的矢量文件。'
  }
  return null
}

export const changeProcessingPhases = new Map<string, { step: number; message: string }>([
  ['PREPARING', { step: 1, message: '正在检查所选影像和模型。' }],
  ['WAITING_BEFORE', { step: 2, message: '正在处理两期分类结果…' }],
  ['ENSURING_BEFORE', { step: 2, message: '正在处理两期分类结果…' }],
  ['ENSURING_AFTER', { step: 2, message: '正在处理两期分类结果…' }],
  ['COMPUTING_MATRIX', { step: 3, message: '两期识别结果已就绪，正在计算变化矩阵…' }],
  ['GENERATING_ARTIFACTS', { step: 4, message: '正在生成结果文件…' }],
])

const sourceLabels = new Map<ChangePeriodSnapshot['source'], string>([
  ['REUSED', '使用已有的分类结果'],
  ['CREATED', '本次需要生成分类结果'],
  ['WAITING', '正在等待之前的分类任务完成'],
])

function periodStatus(period: ChangePeriodSnapshot): string {
  if (period.status === 'SUCCEEDED') return '分类结果已就绪'
  const waiting = inferenceWaitLabel(period.wait_reason)
  if (waiting !== undefined) return waiting
  switch (period.task_status) {
  case 'QUEUED':
    return INFERENCE_QUEUE_LABEL
  case 'RUNNING':
    if (period.execution_stage === 'PREPARING') return '正在准备分类'
    if (period.execution_stage === 'INFERENCING') return '正在分类'
    return '正在处理'
  case 'SUCCEEDED':
    return '正在确认分类结果'
  }
  return period.status === 'PROCESSING' ? '正在处理分类结果' : '暂时还没有进度信息'
}

function describePeriod(period: ChangePeriodSnapshot): PeriodFeedback {
  const source = sourceLabels.get(period.source)
  const legacyReason = typeof period.reason === 'string' ? period.reason : undefined
  const legacyTimeoutReason = legacyReason?.match(/^TIMEOUT: (.+)$/)?.[1]
  const timedOut = period.status === 'TIMEOUT' || period.task_status === 'TIMEOUT' || legacyTimeoutReason !== undefined
  const failed = timedOut || period.status === 'FAILED' || period.task_status === 'FAILED' || Boolean(legacyReason)
  if (failed) {
    const message = period.failure?.message
    return {
      source,
      status: timedOut ? '分类超时' : '分类失败',
      failed,
      reason: getPublicErrorMessage(message) ?? getPublicErrorMessage(legacyTimeoutReason ?? legacyReason),
    }
  }
  return { source, status: periodStatus(period), failed }
}

export function describeChangePeriods(
  periods: Record<keyof ChangeResultReference['periods'], ChangePeriodSnapshot>,
  stopped?: 'STOPPING' | 'STOPPED',
): ChangePeriodFeedback {
  const describe = (period: ChangePeriodSnapshot) => stopped !== undefined && period.status !== 'SUCCEEDED'
    ? { status: stopped === 'STOPPING' ? '正在停止本期处理' : '本项已停止，未使用本期成果', failed: false }
    : describePeriod(period)
  return {
    before: describe(periods.before),
    after: describe(periods.after),
  }
}
