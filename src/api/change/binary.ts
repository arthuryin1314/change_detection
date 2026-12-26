import { heavyTaskHeaders, trackHeavyTask } from '@/api/heavyTask/status'
import { exportResultVector } from '@/api/result/vectorExport'
import type { VectorExportFormat } from '@/types/result/vectorExport'
import type { BinaryChangeInput, BinaryChangeResult, BinaryChangeTask } from '@/types/change/binary'
import type { AreaUnit } from '@/types/common'
import type { HeavyTaskStatusHandler } from '@/types/heavyTask/status'
import { isBinaryChangeTaskId } from '@/utils/change/binaryTaskId'
import request from '@/utils/http/request'

function binaryTaskPath(taskId: string): string {
  if (!isBinaryChangeTaskId(taskId)) throw new Error('二值检测任务编号无效，无法读取任务。请到“变化历史”核对结果')
  return `/binary-change-tasks/${taskId}`
}

export function createBinaryChangeTask(input: BinaryChangeInput): Promise<BinaryChangeTask> {
  return request.post('/binary-change-tasks', input, { silentError: true })
}

export async function getBinaryChangeTask(taskId: string, signal: AbortSignal): Promise<BinaryChangeTask> {
  return request.get(binaryTaskPath(taskId), { signal, silentError: true })
}

export async function getBinaryChangeResult(taskId: string, signal: AbortSignal): Promise<BinaryChangeResult> {
  return request.get(`${binaryTaskPath(taskId)}/result`, { signal, silentError: true })
}

export async function getBinaryChangePreview(taskId: string, signal: AbortSignal): Promise<Blob> {
  return request.get(`${binaryTaskPath(taskId)}/result/preview`, {
    signal,
    responseType: 'blob',
    silentError: true,
    errorSource: 'map',
    fileFormat: 'png',
  })
}

export async function getBinaryChangeRaster(taskId: string, signal: AbortSignal): Promise<Blob> {
  return request.get(`${binaryTaskPath(taskId)}/result/raster`, {
    signal,
    responseType: 'blob',
    timeout: 120000,
    silentError: true,
    errorSource: 'download',
    fileFormat: 'tiff',
  })
}

export function exportBinaryChangeVector(
  taskId: string,
  format: VectorExportFormat,
  signal: AbortSignal,
): Promise<Blob> {
  return exportResultVector(`${binaryTaskPath(taskId)}/result/vector`, format, signal)
}

export async function getBinaryChangeReport(
  taskId: string, unit: AreaUnit, signal: AbortSignal, onStatus?: HeavyTaskStatusHandler,
): Promise<Blob> {
  return trackHeavyTask(operationId => request.get<Blob>(`${binaryTaskPath(taskId)}/result/report.pdf`, {
    params: { unit },
    signal,
    headers: heavyTaskHeaders(operationId),
    responseType: 'blob',
    timeout: 120000,
    silentError: true,
    errorSource: 'report-preview',
    fileFormat: 'pdf',
  }), onStatus, signal)
}
