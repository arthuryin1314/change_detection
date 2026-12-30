import type { ResultModelVersion } from '@/types/model/productionCatalog'

export const resultModelVersionLabels: Record<ResultModelVersion['status'], string> = {
  CURRENT: '当前版本',
  RETAINED: '非当前版本，仍可用于原任务重试',
  OFFLINE: '原版本已停用',
  UNAVAILABLE: '原版本资产异常',
  MISSING: '原版本资产缺失',
  LEGACY_UNVERIFIED: '旧记录未保存可核对的模型版本',
}
