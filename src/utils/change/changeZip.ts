import type { ChangeZipStatus } from '@/types/change/changeZip'

export const changeZipStatusLabels: Record<ChangeZipStatus, string> = {
  queued: '等待打包',
  running: '正在压缩 ZIP',
  ready: 'ZIP 打包完成',
  failed: 'ZIP 打包失败',
  expired: 'ZIP 已到期',
  unavailable: 'ZIP 已不可用',
}
