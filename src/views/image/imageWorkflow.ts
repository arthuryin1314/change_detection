import SparkMD5 from 'spark-md5'
import { trackHeavyTask } from '@/api/heavyTask/status'
import {
  beginImageUpload,
  createImage as createImageRequest,
  updateImage as updateImageRequest,
  uploadImageChunk,
} from '@/api/image/catalog'
import type { HeavyTaskStatus } from '@/types/heavyTask/status'
import type {
  CreateImageInput,
  EditImageInput,
  ImageMetadata,
  ImageRecord,
  ImageUploadProgress,
  ImageUploadSession,
} from '@/types/image/catalog'
import { getRequestError } from '@/utils/http/apiError'

export type {
  CreateImageInput,
  EditImageInput,
  ImageMetadata,
  ImageUploadProgress,
} from '@/types/image/catalog'

const CHUNK_SIZE = 10 * 1024 * 1024
const CHUNK_CONCURRENCY = 3
const CHUNK_RETRIES = 2

type ProgressHandler = (progress: ImageUploadProgress) => void

function reportProgress(
  onProgress: ProgressHandler | undefined,
  phase: ImageUploadProgress['phase'],
  uploadedChunks: number,
  totalChunks: number,
  taskStatus: HeavyTaskStatus | null = null,
): void {
  onProgress?.({
    phase,
    ...(taskStatus === null ? {} : { taskStatus }),
    percentage: phase === 'saving'
      ? 100
      : Math.round((uploadedChunks / totalChunks) * 100) || 0,
    uploadedChunks,
    totalChunks,
  })
}

async function calculateHash(file: File, signal?: AbortSignal): Promise<string> {
  const spark = new SparkMD5.ArrayBuffer()
  const totalChunks = Math.ceil(file.size / CHUNK_SIZE)
  for (let index = 0; index < totalChunks; index += 1) {
    const start = index * CHUNK_SIZE
    const buffer = await file.slice(start, Math.min(start + CHUNK_SIZE, file.size)).arrayBuffer()
    signal?.throwIfAborted()
    spark.append(buffer)
  }
  return spark.end()
}

async function uploadChunkWithRetry(
  uploadId: string, index: number, chunk: Blob, taskId: string, signal?: AbortSignal,
): Promise<void> {
  for (let attempt = 0; attempt <= CHUNK_RETRIES; attempt += 1) {
    signal?.throwIfAborted()
    try {
      await uploadImageChunk(uploadId, index, chunk, signal, taskId)
      return
    } catch (error) {
      const { kind } = getRequestError(error, '', 'upload')
      if (attempt === CHUNK_RETRIES || !['network', 'timeout', 'gateway'].includes(kind)) throw error
    }
  }
}

async function runChunkUploads(
  indexes: number[],
  upload: (index: number) => Promise<void>,
): Promise<void> {
  let next = 0
  let failed = false
  let failure: unknown
  async function worker(): Promise<void> {
    while (!failed && next < indexes.length) {
      const index = indexes[next]
      next += 1
      try {
        await upload(index)
      } catch (error) {
        failed = true
        failure = error
      }
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(CHUNK_CONCURRENCY, indexes.length) }, () => worker()),
  )
  if (failed) throw failure
}

async function uploadFile(
  file: File,
  onProgress?: ProgressHandler,
  signal?: AbortSignal,
): Promise<ImageUploadSession> {
  signal?.throwIfAborted()
  const totalChunks = Math.ceil(file.size / CHUNK_SIZE)
  reportProgress(onProgress, 'hashing', 0, totalChunks)
  const fileHash = await calculateHash(file, signal)
  signal?.throwIfAborted()
  const session = await beginImageUpload({
    fileName: file.name,
    fileSize: file.size,
    chunkSize: CHUNK_SIZE,
    totalChunks,
    fileHash,
  }, signal)
  signal?.throwIfAborted()
  const uploaded = new Set(session.uploadedChunks)
  let uploadedCount = uploaded.size
  reportProgress(onProgress, 'uploading', uploadedCount, session.totalChunks)

  const pending = Array.from(
    { length: session.totalChunks },
    (_, index) => index,
  ).filter(index => !uploaded.has(index))

  if (pending.length > 0) {
    let taskStatus: HeavyTaskStatus | null = null
    await trackHeavyTask(
      taskId => runChunkUploads(pending, async index => {
        const start = index * CHUNK_SIZE
        const chunk = file.slice(start, Math.min(start + CHUNK_SIZE, file.size))
        await uploadChunkWithRetry(session.uploadId, index, chunk, taskId, signal)
        signal?.throwIfAborted()
        uploadedCount += 1
        reportProgress(onProgress, 'uploading', uploadedCount, session.totalChunks, taskStatus)
      }),
      onProgress && (status => {
        taskStatus = status
        reportProgress(onProgress, 'uploading', uploadedCount, session.totalChunks, status)
      }),
      signal,
    )
  }

  return session
}

function formatDate(value: string | Date): string {
  if (typeof value === 'string') return value.slice(0, 10)
  const year = value.getFullYear()
  const month = String(value.getMonth() + 1).padStart(2, '0')
  const day = String(value.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

function buildFormData(metadata: ImageMetadata): FormData {
  const data = new FormData()
  data.append('imageName', metadata.imageName)
  data.append('resolution', String(metadata.resolution))
  data.append('captureDate', formatDate(metadata.captureDate))
  data.append('satellite', metadata.satellite)
  data.append('imageType', metadata.imageType)
  data.append('regionCode', metadata.regionCode)
  return data
}

function appendBoundaryFiles(data: FormData, files: [File, File, File]): void {
  files.forEach(file => data.append('boundaryFiles', file))
}

function saveImage(
  write: (taskId: string) => Promise<ImageRecord>,
  totalChunks: number,
  onProgress?: ProgressHandler,
  signal?: AbortSignal,
): Promise<ImageRecord> {
  reportProgress(onProgress, 'saving', totalChunks, totalChunks)
  signal?.throwIfAborted()
  return trackHeavyTask(
    write,
    onProgress && (status => reportProgress(onProgress, 'saving', totalChunks, totalChunks, status)),
    signal,
  )
}

export async function createImage(
  input: CreateImageInput,
  onProgress?: ProgressHandler,
  signal?: AbortSignal,
): Promise<ImageRecord> {
  const session = await uploadFile(input.imageFile, onProgress, signal)
  const data = buildFormData(input)
  data.append('uploadId', session.uploadId)
  appendBoundaryFiles(data, input.boundaryFiles)
  return saveImage(taskId => createImageRequest(data, signal, taskId), session.totalChunks, onProgress, signal)
}

export async function editImage(
  imageId: number,
  input: EditImageInput,
  onProgress?: ProgressHandler,
  signal?: AbortSignal,
): Promise<ImageRecord> {
  const session = input.imageFile
    ? await uploadFile(input.imageFile, onProgress, signal)
    : undefined
  const data = buildFormData(input)
  if (input.boundaryFiles) appendBoundaryFiles(data, input.boundaryFiles)
  if (session === undefined) {
    reportProgress(onProgress, 'saving', 0, 0)
    signal?.throwIfAborted()
    return updateImageRequest(imageId, data, signal)
  }
  data.append('uploadId', session.uploadId)
  return saveImage(taskId => updateImageRequest(imageId, data, signal, taskId), session.totalChunks, onProgress, signal)
}
