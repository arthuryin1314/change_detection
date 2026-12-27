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
