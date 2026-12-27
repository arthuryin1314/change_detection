import type { ChangePeriodSnapshot, ChangeResultReference } from '@/types/change/classification'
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
): ChangePeriodFeedback {
  return {
    before: describePeriod(periods.before),
    after: describePeriod(periods.after),
  }
}
