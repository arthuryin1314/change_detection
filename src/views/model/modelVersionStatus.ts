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

export const validationPassedDescription = '已用测试影像通过运行验证。识别精度需另行评估。'

export function usageStatusDescription(version: ManagedModelVersionSummary): string | undefined {
  if (version.usage_status === 'CURRENT') {
    return version.availability === 'AVAILABLE'
      ? '当前使用，新任务将使用此版本。'
      : '这是当前版本，暂时无法接收新任务。请联系开发人员。'
  }
  if (version.usage_status === 'OFFLINE') {
    return version.allowed_actions.includes('restore')
      ? '此版本已停用。需要再次使用时，可在版本状态点“恢复为当前版本”。'
      : '此版本已停用。'
  }
  if (version.validation_status === 'PASSED') {
    return version.allowed_actions.includes('set_current')
      ? '此版本尚未启用。需要用于新任务时，可点“设为当前版本”。'
      : '此版本尚未启用。'
  }
}
