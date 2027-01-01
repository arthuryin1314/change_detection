import type { PdfReportItem, PdfReportQuery } from '@/types/change/pdfReport'
import { isUnavailableBinaryRasterStatus } from '@/utils/change/binaryRasterStatus'
import { isRecord, type ApiErrorDetails } from '@/utils/http/apiError'

const reportResources = new Map([
  ['classification', { label: '分类结果', needsSupport: true }],
  ['image', { label: '原影像记录', needsSupport: false }],
  ['original', { label: '原图', needsSupport: false }],
  ['mask', { label: '分类图或有效区域文件', needsSupport: true }],
  ['area', { label: '面积统计', needsSupport: false }],
  ['raster', { label: '二值变化图', needsSupport: false }],
  ['transition_artifact', { label: '变化转移图', needsSupport: false }],
  ['report_snapshot', { label: '原报告资料快照', needsSupport: false }],
])

const phaseLabels = new Map([
  ['PREPARING', '准备报告资料'],
  ['VERIFYING_SOURCES', '核对影像和检测结果'],
  ['PREPARING_IMAGES', '准备图件和缩略图'],
  ['RENDERING_PDF', '排版生成 PDF'],
  ['SAVING', '保存 PDF 文件'],
])

const statusLabels: Record<PdfReportItem['status'], string> = {
  queued: '等待空闲的导出资源',
  running: '正在生成报告',
  ready: 'PDF 已导出',
  failed: 'PDF 导出失败',
  expired: 'PDF 已过期，可手动重新导出',
  unavailable: 'PDF 文件已不可用',
}

const versionLabels: Record<PdfReportItem['operation'], string> = {
  initial: '原版',
  update: '更新版',
  rebuild: '重建版',
  retry: '重试版',
  reexport: '重新导出版',
}

export function pdfReportVersionLabel({ operation, id }: Pick<PdfReportItem, 'operation' | 'id'>): string {
  return `${versionLabels[operation]} #${id}`
}

export function pdfReportPhase({ phase, status, reason }: Pick<PdfReportItem, 'phase' | 'status' | 'reason'>): string {
  return reason ?? phaseLabels.get(phase) ?? statusLabels[status]
}

export function pdfReportFailureMessage(
  { message, data }: { message: string; data?: ApiErrorDetails },
  source: PdfReportQuery['source'],
): string {
  if (source === 'binary_change' && isUnavailableBinaryRasterStatus(data?.raster_status)) {
    return `${message.replace(/[。！？]$/u, '')}。请到检测结果点“重新检查”。`
  }
  if (data?.error_code !== 'REPORT_ITEMS_MISSING' || data.missing_items === undefined) return message

  const toCheck: string[] = []
  const toReport: string[] = []
  for (const item of data.missing_items) {
    if (!isRecord(item) || typeof item.resource !== 'string') continue
    const resource = reportResources.get(item.resource)
    if (resource === undefined) continue
    const period = item.period === 'before' ? '变化前' : item.period === 'after' ? '变化后' : ''
    const resources = resource.needsSupport ? toReport : toCheck
    resources.push(period + resource.label)
  }
  if (toCheck.length === 0 && toReport.length === 0) return message
  const check = toCheck.length === 0 ? '' : `请核对${toCheck.join('、')}是否可用。`
  const support = toReport.length === 0 ? '' : `${toReport.join('、')}暂不可用，请联系开发人员。`
  return `报告资料不全，暂时无法生成。${check}${support}`
}
