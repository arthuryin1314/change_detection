import type { InferenceWaitReason } from '@/types/result/inferenceProgress'

export const INFERENCE_QUEUE_LABEL = '正在排队，轮到后会自动开始'

const waitLabels = new Map<InferenceWaitReason, string>([
  ['QUEUED', INFERENCE_QUEUE_LABEL],
  ['WORKER_OFFLINE', '推理服务尚未启动，任务会继续等待'],
  ['WORKER_UNRESPONSIVE', '推理服务暂时无响应，任务会继续等待'],
  ['VERIFYING', '正在核对原任务状态'],
])

export function inferenceWaitLabel(reason: InferenceWaitReason | null | undefined): string | undefined {
  return reason == null ? undefined : waitLabels.get(reason)
}

export function stoppedInferenceMessage(status: 'STOPPING' | 'STOPPED', preservesSharedWork: boolean | undefined): string {
  if (status === 'STOPPING') return '正在停止，等待后台确认。'
  return preservesSharedWork ? '任务已停止。其他任务仍需要的计算会继续。' : '任务已停止。'
}
