import type { ModelVersionStatus } from '@/types/model/catalog'

export const modelVersionStatus: Record<ModelVersionStatus, string> = {
  UPLOADING: '已收到，等待准备运行环境',
  BUILDING: '正在准备运行环境',
  VALIDATING: '正在检查模型能否运行',
  AVAILABLE: '运行检查已通过',
  BUILD_FAILED: '准备运行环境失败',
  VALIDATION_FAILED: '运行检查失败',
  OFFLINE: '已下线',
}
