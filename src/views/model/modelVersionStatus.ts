import type { ManagedModelVersionSummary, ModelValidationStatus, ModelVersionStatus } from '@/types/model/catalog'

export const modelVersionStatus: Record<ModelVersionStatus, string> = {
  UPLOADING: '已收到，等待准备运行环境',
  BUILDING: '正在准备运行环境',
  VALIDATING: '正在检查模型能否运行',
  AVAILABLE: '运行检查已通过',
  BUILD_FAILED: '准备运行环境失败',
  VALIDATION_FAILED: '运行检查失败',
  OFFLINE: '已停用',
}

export const validationStatusLabel: Record<ModelValidationStatus, string> = {
  PENDING: '验证中',
  PASSED: '验证通过',
  FAILED: '验证失败',
}

export function usageStatusLabel(version: ManagedModelVersionSummary): string {
  if (version.usage_status === 'CURRENT') return '当前使用'
  if (version.usage_status === 'OFFLINE') return '已停用'
  return '尚未启用'
}
