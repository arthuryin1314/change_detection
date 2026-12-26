export interface HeavyTaskStatus {
  state: 'waiting' | 'running'
  reason: 'upload' | 'disk' | 'cpu'
}

export type HeavyTaskStatusHandler = (status: HeavyTaskStatus | null) => void
