export const inferenceWaitReasons = ['QUEUED', 'WORKER_OFFLINE', 'WORKER_UNRESPONSIVE', 'VERIFYING'] as const
export type InferenceWaitReason = typeof inferenceWaitReasons[number]
