import type { VectorExportFormat, VectorExportStatus } from '@/types/result/vectorExport'

export const vectorFormatLabels: Record<VectorExportFormat, string> = { gpkg: 'GeoPackage', shp: 'Shapefile ZIP' }
export const vectorExportReadyMessage = '矢量已经导出完毕'

export const vectorStatusLabels: Record<VectorExportStatus, string> = {
  queued: '排队中。',
  running: '正在生成。',
  ready: '文件已生成，可下载。',
  failed: '生成失败。',
  expired: '文件已到期。',
  unavailable: '文件已不可用。',
}

export function vectorExportPending(status: VectorExportStatus): boolean {
  return status === 'queued' || status === 'running'
}

export function vectorFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KB`
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} MB`
  return `${(bytes / 1024 ** 3).toFixed(1)} GB`
}
