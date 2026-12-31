import type { BinaryChangeStatus } from '@/types/change/binary'
import type { InferenceWaitReason } from '@/types/result/inferenceProgress'
import { INFERENCE_QUEUE_LABEL, inferenceWaitLabel, stoppedInferenceMessage } from '@/utils/result/inferenceProgress'

const steps = ['排队', '正在检测', '完成'] as const
const phases = {
  QUEUED: { active: 0, message: INFERENCE_QUEUE_LABEL },
  RUNNING: { active: 1, message: '正在检测…' },
  SUCCEEDED: { active: steps.length, message: '检测完成' },
  FAILED: { active: -1, message: '检测失败' },
  TIMEOUT: { active: -1, message: '检测超时' },
  CANCELLED: { active: -1, message: '已取消排队' },
  STOPPING: { active: 1, message: stoppedInferenceMessage('STOPPING', undefined) },
  STOPPED: { active: -1, message: stoppedInferenceMessage('STOPPED', undefined) },
}

export function binaryProgress(
  status: BinaryChangeStatus,
  waitReason: InferenceWaitReason | null | undefined,
  hasStarted = false,
  preservesSharedWork?: boolean,
) {
  const phase = phases[status]
  const failed = status === 'FAILED' || status === 'TIMEOUT'
  const waitMessage = status === 'QUEUED' || status === 'RUNNING' ? inferenceWaitLabel(waitReason) : undefined
  return {
    steps,
    active: failed && hasStarted ? phases.RUNNING.active : phase.active,
    message: status === 'STOPPED' ? stoppedInferenceMessage(status, preservesSharedWork) : waitMessage ?? phase.message,
    failed,
    waiting: status === 'QUEUED' || waitMessage !== undefined,
  }
}
