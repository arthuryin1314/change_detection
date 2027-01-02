import { AxiosError } from 'axios'
import { heavyTaskHeaders, trackHeavyTask } from '@/api/heavyTask/status'
import type { BinaryChangeInput, BinaryChangeRepair, BinaryChangeResult, BinaryChangeRetry, BinaryChangeTask } from '@/types/change/binary'
import type { AreaUnit } from '@/types/common'
import type { HeavyTaskStatusHandler } from '@/types/heavyTask/status'
import { isBinaryChangeRequestId, isBinaryChangeTaskId } from '@/utils/change/binaryTaskId'
import { isRecord } from '@/utils/http/apiError'
import request from '@/utils/http/request'

function binaryTaskPath(taskId: string): string {
  if (!isBinaryChangeTaskId(taskId)) throw new Error('二值检测任务编号无效，无法读取任务。请到“变化历史”核对结果')
  return `/binary-change-tasks/${taskId}`
}

function readBinaryChangeTask(task: unknown): BinaryChangeTask {
  if (!isRecord(task) || typeof task.task_id !== 'string' || !isBinaryChangeTaskId(task.task_id)
    || !['QUEUED', 'RUNNING', 'SUCCEEDED', 'FAILED', 'TIMEOUT', 'CANCELLED', 'STOPPING', 'STOPPED'].some(status => status === task.status)
    || (task.can_cancel !== undefined && typeof task.can_cancel !== 'boolean')
    || (task.can_stop !== undefined && typeof task.can_stop !== 'boolean')
    || (task.stop_preserves_shared_work !== undefined && typeof task.stop_preserves_shared_work !== 'boolean')
    || ![task.personal_task_id, task.attempt_no].every(id => id == null || typeof id === 'number' && Number.isSafeInteger(id) && id > 0)
    || !isRecord(task.source) || !isRecord(task.source.before) || !isRecord(task.source.after) || !isRecord(task.source.model)
    || typeof task.source.model.id !== 'number' || !Number.isSafeInteger(task.source.model.id) || task.source.model.id <= 0
    || (task.current_model != null && (!isRecord(task.current_model) || task.current_model.id !== task.source.model.id
      || typeof task.current_model.name !== 'string'
      || typeof task.current_model.version_id !== 'number' || !Number.isSafeInteger(task.current_model.version_id)
      || task.current_model.version_id <= 0 || typeof task.current_model.version !== 'string' || !task.current_model.version))
    || (task.failure !== null && (!isRecord(task.failure)
      || typeof task.failure.code !== 'string' || typeof task.failure.message !== 'string'))) {
    throw new AxiosError('暂时无法读取二值检测任务。', AxiosError.ERR_BAD_RESPONSE)
  }
  return task as unknown as BinaryChangeTask
}

function readBinaryChangeReceipt(data: unknown, requestId: string): BinaryChangeTask {
  const receipt = readBinaryChangeTask(data)
  if (receipt.request_id !== requestId) {
    throw new AxiosError('暂时无法确认二值检测提交。', AxiosError.ERR_BAD_RESPONSE)
  }
  return receipt
}

function readBinaryChangeRepair(data: unknown, taskId: string, requestId?: string): BinaryChangeRepair {
  if (!isRecord(data) || data.task_id !== taskId || typeof data.request_id !== 'string'
    || !isBinaryChangeRequestId(data.request_id) || (requestId !== undefined && data.request_id !== requestId)
    || typeof data.id !== 'string' || !isBinaryChangeTaskId(data.id)
    || typeof data.personal_task_id !== 'number' || !Number.isSafeInteger(data.personal_task_id) || data.personal_task_id <= 0
    || !['QUEUED', 'RUNNING', 'SUCCEEDED', 'FAILED', 'TIMEOUT', 'CANCELLED', 'STOPPING', 'STOPPED'].some(status => status === data.status)
    || ![null, 'PREPARING', 'INFERENCING', 'RECOVERING'].some(stage => stage === data.execution_stage)
    || (data.failure !== null && (!isRecord(data.failure)
      || typeof data.failure.code !== 'string' || typeof data.failure.message !== 'string'))
    || typeof data.created_at !== 'string' || (data.finished_at !== null && typeof data.finished_at !== 'string')) {
    throw new AxiosError('暂时无法核对二值检测修复状态。', AxiosError.ERR_BAD_RESPONSE)
  }
  return data as unknown as BinaryChangeRepair
}

function readBinaryChangeResult(data: unknown, taskId: string): BinaryChangeResult {
  if (!isRecord(data) || data.task_id !== taskId
    || (data.repair_allowed !== undefined && typeof data.repair_allowed !== 'boolean')
    || (data.repair_unavailable_reason != null && typeof data.repair_unavailable_reason !== 'string')) {
    throw new AxiosError('暂时无法核对二值检测结果。', AxiosError.ERR_BAD_RESPONSE)
  }
  if (data.repair != null) readBinaryChangeRepair(data.repair, taskId)
  return data as unknown as BinaryChangeResult
}

export async function createBinaryChangeTask(
  input: BinaryChangeInput, requestId: string, signal: AbortSignal,
): Promise<BinaryChangeTask> {
  return readBinaryChangeReceipt(await request.post(
    '/binary-change-tasks', { ...input, request_id: requestId }, { signal, silentError: true },
  ), requestId)
}

export async function getBinaryChangeRequest(requestId: string, signal: AbortSignal): Promise<BinaryChangeTask> {
  if (!isBinaryChangeRequestId(requestId)) throw new Error('二值检测提交编号无效。')
  return readBinaryChangeReceipt(await request.get(
    `/binary-change-tasks/requests/${requestId}`, { signal, silentError: true },
  ), requestId)
}

export async function retryBinaryChangeTask(
  { task_id, ...context }: BinaryChangeRetry, requestId: string, signal: AbortSignal,
): Promise<BinaryChangeTask> {
  return readBinaryChangeReceipt(await request.post(
    `${binaryTaskPath(task_id)}/retry`, { ...context, request_id: requestId }, { signal, silentError: true },
  ), requestId)
}

export async function getBinaryChangeTask(
  taskId: string, signal: AbortSignal, personalTaskId?: number,
): Promise<BinaryChangeTask> {
  const task = readBinaryChangeTask(await request.get(binaryTaskPath(taskId), {
    signal, silentError: true, ...(personalTaskId === undefined ? {} : { params: { personal_task_id: personalTaskId } }),
  }))
  if (personalTaskId !== undefined && task.personal_task_id != null && task.personal_task_id !== personalTaskId) {
    throw new AxiosError('暂时无法核对原来的二值检测任务。', AxiosError.ERR_BAD_RESPONSE)
  }
  return task
}

export async function getBinaryChangeResult(taskId: string, signal: AbortSignal): Promise<BinaryChangeResult> {
  return readBinaryChangeResult(await request.get(`${binaryTaskPath(taskId)}/result`, { signal, silentError: true }), taskId)
}

export async function checkBinaryChangeResult(taskId: string, signal: AbortSignal): Promise<BinaryChangeResult> {
  return readBinaryChangeResult(await request.post(`${binaryTaskPath(taskId)}/result/check`, undefined, { signal, silentError: true }), taskId)
}

export async function createBinaryChangeRepair(taskId: string, requestId: string, signal: AbortSignal): Promise<BinaryChangeRepair> {
  return readBinaryChangeRepair(await request.post(`${binaryTaskPath(taskId)}/result/repairs`, { request_id: requestId }, {
    signal, silentError: true,
  }), taskId, requestId)
}

export async function getBinaryChangeRepair(taskId: string, requestId: string, signal: AbortSignal): Promise<BinaryChangeRepair> {
  if (!isBinaryChangeRequestId(requestId)) throw new Error('二值检测修复编号无效。')
  return readBinaryChangeRepair(await request.get(`${binaryTaskPath(taskId)}/result/repairs/requests/${requestId}`, {
    signal, silentError: true,
  }), taskId, requestId)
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
