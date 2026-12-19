import type { ChangePeriodProgress, ChangeResultErrorData, ChangeResultReference } from '@/types/change/classification'

interface PeriodFeedback {
  source?: string
  status: string
  failed: boolean
  reason?: string
}

export type ChangePeriodFeedback = Record<keyof ChangeResultReference['periods'], PeriodFeedback>

export const changeProcessingPhases = new Map<string, { step: number; message: string }>([
  ['PREPARING', { step: 1, message: '正在冻结并核对提交时的输入版本…' }],
  ['WAITING_BEFORE', { step: 2, message: '正在处理两期分类结果…' }],
  ['ENSURING_BEFORE', { step: 2, message: '正在处理两期分类结果…' }],
  ['ENSURING_AFTER', { step: 2, message: '正在处理两期分类结果…' }],
  ['COMPUTING_MATRIX', { step: 3, message: '两期识别结果已就绪，正在计算变化矩阵…' }],
  ['GENERATING_ARTIFACTS', { step: 4, message: '正在生成结果文件…' }],
])

const sourceLabels = new Map<ChangePeriodProgress['source'], string>([
  ['REUSED', '复用已有结果'],
  ['CREATED', '本次新建作业'],
  ['WAITING', '等待已有作业'],
])

function periodStatus(period: ChangePeriodProgress | undefined): string {
  if (period?.status === 'SUCCEEDED') return '分类结果已就绪'
  switch (period?.task_status) {
  case 'QUEUED':
    return '作业排队中'
  case 'RUNNING':
    if (period.execution_stage === 'PREPARING') return '作业运行中，正在准备推理资源'
    if (period.execution_stage === 'INFERENCING') return '作业运行中，推理中'
    return '作业运行中'
  case 'SUCCEEDED':
    return '作业已完成，分类结果待确认'
  }
  return period?.status === 'PROCESSING' ? '正在处理分类结果' : '暂无明确进度'
}

function describePeriod(
  period: ChangePeriodProgress | undefined,
  error: NonNullable<ChangeResultErrorData['periods']>['before'],
): PeriodFeedback {
  const source = sourceLabels.get(period?.source)
  const legacyReason = typeof error?.reason === 'string' ? error.reason : undefined
  const legacyTimeoutReason = legacyReason?.match(/^TIMEOUT: (.+)$/)?.[1]
  const timedOut = error?.status === 'TIMEOUT' || period?.task_status === 'TIMEOUT' || legacyTimeoutReason !== undefined
  const failed = timedOut || error?.status === 'FAILED' || period?.task_status === 'FAILED' || Boolean(legacyReason)
  if (failed) {
    const message = period?.failure?.message
    return {
      source,
      status: timedOut ? '分类超时' : '分类失败',
      failed,
      reason: typeof message === 'string' && message !== '' ? message : legacyTimeoutReason ?? legacyReason,
    }
  }
  return { source, status: periodStatus(period), failed }
}

export function describeChangePeriods(
  periods: Partial<ChangeResultReference['periods']>,
  errors?: ChangeResultErrorData['periods'],
): ChangePeriodFeedback {
  return {
    before: describePeriod(periods.before, errors?.before),
    after: describePeriod(periods.after, errors?.after),
  }
}
