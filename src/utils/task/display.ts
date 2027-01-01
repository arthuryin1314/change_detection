import type { PersonalTask, TaskKind, TaskStatus } from '@/types/task/center'
import { binaryProgress } from '@/utils/change/binaryProgress'
import { changeMappingInProgress, changeMappingLabel, changePhaseSteps, changeProcessingPhases, describeChangePeriods } from '@/utils/change/classificationProgress'
import { getPublicErrorMessage } from '@/utils/http/apiError'
import { inferenceWaitLabel, stoppedInferenceMessage } from '@/utils/result/inferenceProgress'
import { vectorStatusLabels } from '@/utils/result/vectorExport'
import { pdfReportPhase } from '@/utils/change/pdfReport'
import { changeZipStatusLabels } from '@/utils/change/changeZip'

export const taskKindLabels: Record<TaskKind, string> = {
  identification: '地物识别',
  binary_change: '二值变化检测',
  classification_change: '地物分类对比',
  binary_repair: '二值成果修复',
  vector_export: '矢量导出',
  pdf_report: 'PDF 导出',
  change_zip: 'ZIP 打包',
}

export const taskStatusLabels: Record<TaskStatus, string> = {
  QUEUED: '排队中', RUNNING: '进行中', SUCCEEDED: '已完成', PARTIAL: '部分完成', FAILED: '失败', CANCELLED: '已取消',
  STOPPING: '正在停止', STOPPED: '已停止',
}

const inferenceSteps = ['排队', '准备任务', '处理', '完成']
const finalMessages: Partial<Record<TaskStatus, string>> = {
  SUCCEEDED: '任务结果已生成', PARTIAL: '任务部分完成', FAILED: '任务失败，暂无具体原因', CANCELLED: '已取消排队',
}
const inferencePhases = new Map([
  ['QUEUED', { step: 0, message: '正在排队' }],
  ['PREPARING', { step: 1, message: '正在准备推理' }],
  ['RUNNING', { step: 2, message: '正在处理' }],
  ['INFERENCING', { step: 2, message: '正在执行推理' }],
])

const dateFormat = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'short', timeStyle: 'medium' })

export function taskTime(time: string): string {
  return dateFormat.format(new Date(time))
}

export function activeTask(task: PersonalTask): boolean {
  return task.status === 'QUEUED' || task.status === 'RUNNING' || task.status === 'STOPPING'
    || (task.kind === 'classification_change' && task.target?.history_available === true
      && changeMappingInProgress(task.target.mapping_status))
}

export function taskRemovalLabel(task: PersonalTask): string | null {
  if (task.kind === 'vector_export' || task.kind === 'binary_repair' || task.kind === 'pdf_report' || task.kind === 'change_zip') return null
  if (task.status === 'CANCELLED') return '移除已取消记录'
  if (task.status === 'STOPPED') return '移除已停止记录'
  return task.status === 'FAILED' ? '移除失败记录' : null
}

export function taskProgress(task: PersonalTask) {
  const zip = task.zip_item
  if (zip != null) {
    const expires = zip.status === 'ready' && zip.expires_at !== null ? `到期时间 ${taskTime(zip.expires_at)}` : null
    return { steps: [], active: -1, message: zip.reason ?? expires ?? (activeTask(task) ? null : changeZipStatusLabels[zip.status]) }
  }
  const report = task.report_item
  if (report != null) {
    const steps = ['排队', '生成 PDF', '完成']
    const active = report.status === 'queued' ? 0 : report.status === 'running' ? 1 : steps.length
    const phase = pdfReportPhase(report)
    return {
      steps,
      active,
      message: activeTask(task) ? `PDF 正在导出 · ${phase} · ${report.progress}%` : phase,
    }
  }
  const exported = task.export_item
  if (exported != null) {
    const steps = ['排队', '生成矢量', '完成']
    const active = exported.status === 'queued' ? 0 : exported.status === 'running' ? 1 : steps.length
    const expires = exported.status === 'ready' && exported.expires_at !== null ? `到期时间 ${taskTime(exported.expires_at)}` : null
    return {
      steps,
      active,
      message: exported.reason ?? expires ?? vectorStatusLabels[exported.status],
    }
  }
  const queue = task.queue_position === null ? null : `排队第 ${task.queue_position} 位`
  if (task.kind === 'binary_repair') {
    const steps = ['排队', '修复', '完成']
    if (task.status === 'SUCCEEDED') return { steps, active: steps.length, message: '修复成功，已补回受损文件。' }
    if (task.wait_reason === 'VERIFYING' && (task.status === 'QUEUED' || task.status === 'RUNNING')) {
      return { steps, active: task.status === 'QUEUED' ? 0 : 1, message: '正在核对修复进度' }
    }
    if (task.status === 'QUEUED') return { steps, active: 0, message: queue ?? '修复排队中' }
    if (task.status === 'RUNNING') {
      const phase = task.phase === 'RECOVERING' ? '正在核对修复进度'
        : task.phase === 'PREPARING' ? '正在准备原图和原模型版本'
          : task.phase === 'INFERENCING' ? '正在用原条件重新推理' : '正在修复'
      return { steps, active: 1, message: phase }
    }
    return { steps, active: -1, message: task.failure_reason ?? taskStatusLabels[task.status] }
  }
  const terminalText = task.failure_reason ?? finalMessages[task.status] ?? taskStatusLabels[task.status]
  const isComparison = task.kind === 'classification_change'
  const steps = isComparison ? changePhaseSteps : inferenceSteps
  if (task.kind === 'binary_change' && task.status !== 'PARTIAL') {
    const hasStarted = ['PREPARING', 'RUNNING', 'INFERENCING'].includes(task.phase)
    const { steps, active, message } = binaryProgress(task.status, task.wait_reason, hasStarted, task.stop_preserves_shared_work)
    return { steps, active, message: activeTask(task) || task.status === 'STOPPED' ? [queue, message].filter(Boolean).join(' · ') : terminalText }
  }
  if (task.status === 'STOPPING' || task.status === 'STOPPED') {
    return { steps, active: -1, message: stoppedInferenceMessage(task.status, task.stop_preserves_shared_work) }
  }

  const phase = (isComparison ? changeProcessingPhases : inferencePhases).get(task.phase)
  const mapping = isComparison && task.target?.history_available ? task.target : null
  const mappingLabel = mapping === null ? null : changeMappingLabel(mapping)
  if (mappingLabel !== null && mapping?.mapping_status !== 'SUCCEEDED') {
    const detail = getPublicErrorMessage(mapping?.mapping_message)
    return {
      steps,
      active: mapping?.mapping_status === 'LEGACY_NO_MAP' ? steps.length : steps.length - 2,
      message: [`变化面积表已保存，${mappingLabel}。`, detail].filter(Boolean).join(' '),
    }
  }
  const active = task.status === 'SUCCEEDED' ? steps.length : phase?.step ?? (task.status === 'QUEUED' ? 0 : -1)
  const waiting = inferenceWaitLabel(task.wait_reason)
  const message = activeTask(task)
    ? [queue, waiting ?? phase?.message ?? (task.status === 'QUEUED' ? '正在等待计算资源' : '正在处理，暂无更详细的进度')].filter(Boolean).join(' · ')
    : terminalText
  return { steps, active, message }
}

export function taskPeriods(periods: PersonalTask['periods'], status: TaskStatus) {
  if (periods === null) return []
  const stopped = status === 'STOPPING' || status === 'STOPPED' ? status : undefined
  const described = describeChangePeriods(periods, stopped)
  return (['before', 'after'] as const).map(period => {
    const queue = stopped === undefined ? periods[period].queue_position : null
    return {
      label: period === 'before' ? '前期影像' : '后期影像',
      ...described[period],
      reused: periods[period].source === 'REUSED',
      queueLabel: queue == null ? null : `排队第 ${queue} 位`,
    }
  })
}
