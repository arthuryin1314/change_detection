import { CircleCheckFilled, CircleCloseFilled, InfoFilled, WarningFilled } from '@element-plus/icons-vue'
import type { NotificationItem, NotificationModelTarget, NotificationOutcome, OpenedNotification } from '@/types/notification/messages'
import type { RouteLocationRaw } from 'vue-router'
import { vectorExportReadyMessage } from '@/utils/result/vectorExport'

export const outcomeDisplay = {
  success: { label: '成功', icon: CircleCheckFilled },
  failed: { label: '失败', icon: CircleCloseFilled },
  partial: { label: '部分完成', icon: WarningFilled },
  cancelled: { label: '已取消', icon: InfoFilled },
  stopped: { label: '已停止', icon: InfoFilled },
} satisfies Record<NotificationOutcome, { label: string; icon: typeof InfoFilled }>

export function messageAction(outcome: NotificationOutcome | null): string {
  if (outcome === 'cancelled' || outcome === 'stopped') return '查看任务'
  return outcome === 'failed' ? '查看原因' : '查看结果'
}

export function reminderTitle({ operation_type, outcome, title }: NotificationItem): string {
  if (operation_type === 'change_zip' && outcome === 'success') return 'ZIP 打包完成'
  if (operation_type === 'change_zip' && outcome === 'failed') return 'ZIP 打包失败'
  if (operation_type === 'vector_export') return title
  if (operation_type === 'pdf_report' && outcome === 'success') return 'PDF 导出完成'
  if (operation_type === 'pdf_report' && outcome === 'failed') return 'PDF 导出失败'
  if (operation_type === 'model_validation' && outcome === 'success') return '模型验证通过'
  if (operation_type === 'model_validation' && outcome === 'failed') return '模型验证失败'
  return outcome === null ? '新消息' : outcomeDisplay[outcome].label
}

export function reminderSubject({ operation_type, outcome, title }: NotificationItem): string {
  if (operation_type !== 'vector_export' || outcome === null) return title
  if (outcome === 'success') return vectorExportReadyMessage
  if (outcome === 'failed') return '矢量导出失败'
  return outcomeDisplay[outcome].label
}

const dateFormat = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'short', timeStyle: 'short' })

export function formatMessageTime(time: string): string {
  return dateFormat.format(new Date(time))
}

interface TargetAction {
  label: string
  location: RouteLocationRaw
}

const targetActions = new Map<string, (target: NotificationModelTarget) => TargetAction | null>([
  ['model_validation', ({ model_id, version_id }) => {
    if (model_id === null || version_id === null) return null
    return {
      label: '查看模型版本',
      location: { name: 'modelDatabase', query: { modelId: model_id, versionId: version_id } },
    }
  }],
])

export function notificationTarget({ item, target }: OpenedNotification): TargetAction | null {
  if (target.status !== 'available') return null
  if (item.operation_type === 'image_map_publication' && 'image_id' in target) {
    return {
      label: '查看影像预览',
      location: { name: 'Database', query: { imageId: target.image_id, imageVersion: target.content_version } },
    }
  }
  if (item.operation_type === 'change_mapping' && 'change_result_id' in target) {
    return {
      label: '查看变化记录',
      location: { name: 'ChangeHistory', query: { mode: 'classification', resultId: target.change_result_id } },
    }
  }
  return 'model_id' in target ? targetActions.get(item.operation_type)?.(target) ?? null : null
}
