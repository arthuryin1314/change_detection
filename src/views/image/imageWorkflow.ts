import { AxiosError } from 'axios'
import { trackHeavyTask } from '@/api/heavyTask/status'
import { createImage as createImageRequest, updateImage as updateImageRequest } from '@/api/image/catalog'
import { beginImageUpload, getImageUpload, uploadImageChunk } from '@/api/image/uploads'
import type { HeavyTaskStatus } from '@/types/heavyTask/status'
import type {
  CreateImageInput,
  EditImageInput,
  ImageRecord,
} from '@/types/image/catalog'
import type {
  BeginImageUploadInput,
  ImageUploadDraft,
  ImageUploadMetadata,
  ImageUploadProgress,
  ImageUploadSession,
  ImageUploadTarget,
} from '@/types/image/uploads'
import { getRequestError } from '@/utils/http/apiError'
import { createRequestId } from '@/utils/http/requestId'
import { calculateImageUploadHash } from './imageUploadFingerprint'

export type {
  CreateImageInput,
  EditImageInput,
  ImageMetadata,
} from '@/types/image/catalog'
export type { ImageUploadProgress } from '@/types/image/uploads'

const CHUNK_SIZE = 10 * 1024 * 1024
const CHUNK_CONCURRENCY = 3
const CHUNK_RETRIES = 2

type ProgressHandler = (progress: ImageUploadProgress) => void
type AttemptOptions = {
  remember: (draft: ImageUploadDraft) => void
  onProgress?: ProgressHandler
  signal?: AbortSignal
  originalRegionCode?: string
}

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

async function uploadChunkWithRetry(
  upload: BeginImageUploadInput, index: number, chunk: Blob, taskId: string, signal?: AbortSignal,
): Promise<void> {
  for (let attempt = 0; attempt <= CHUNK_RETRIES; attempt += 1) {
    signal?.throwIfAborted()
    try {
      await uploadImageChunk(upload, index, chunk, signal, taskId)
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

async function uploadMissingChunks(
  file: File,
  session: ImageUploadSession,
  upload: BeginImageUploadInput,
  onProgress?: ProgressHandler,
  signal?: AbortSignal,
): Promise<void> {
  signal?.throwIfAborted()
  const uploaded = new Set(session.uploadedChunks)
  let uploadedCount = uploaded.size
  reportProgress(onProgress, 'uploading', uploadedCount, session.totalChunks)

  const pending = Array.from(
    { length: session.totalChunks },
    (_, index) => index,
  ).filter(index => !uploaded.has(index))

  if (pending.length === 0) return
  let taskStatus: HeavyTaskStatus | null = null
  await trackHeavyTask(
    taskId => runChunkUploads(pending, async index => {
      const start = index * upload.chunkSize
      const chunk = file.slice(start, Math.min(start + upload.chunkSize, file.size))
      await uploadChunkWithRetry(upload, index, chunk, taskId, signal)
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

function formatDate(value: string | Date): string {
  if (typeof value === 'string') return value.slice(0, 10)
  const year = value.getFullYear()
  const month = String(value.getMonth() + 1).padStart(2, '0')
  const day = String(value.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

function buildFormData(metadata: Omit<EditImageInput, 'imageFile'>): FormData {
  const data = new FormData()
  data.append('imageName', metadata.imageName)
  data.append('resolutionX', metadata.resolutionX.trim())
  data.append('resolutionY', metadata.resolutionY.trim())
  data.append('captureDate', formatDate(metadata.captureDate))
  data.append('satellite', metadata.satellite)
  data.append('imageType', metadata.imageType)
  if (metadata.regionCode !== undefined) data.append('regionCode', metadata.regionCode)
  if (metadata.regionVersion !== undefined) data.append('regionVersion', metadata.regionVersion)
  return data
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

function uploadMetadata(input: Omit<EditImageInput, 'imageFile'>): ImageUploadMetadata {
  return { ...input, captureDate: formatDate(input.captureDate) }
}

async function startImageUpload(
  target: ImageUploadTarget,
  input: EditImageInput & { imageFile: File },
  { remember, onProgress, signal, originalRegionCode }: AttemptOptions,
): Promise<ImageUploadSession> {
  signal?.throwIfAborted()
  const { imageFile, ...metadata } = input
  if (imageFile.size === 0) throw new Error('请选择非空的 TIFF 影像文件。')
  const totalChunks = Math.ceil(imageFile.size / CHUNK_SIZE)
  reportProgress(onProgress, 'hashing', 0, totalChunks)
  const hashAlgorithm = crypto.subtle ? 'sha256-parts-v1' : 'md5'
  const fileHash = await calculateImageUploadHash(imageFile, CHUNK_SIZE, hashAlgorithm, signal)
  signal?.throwIfAborted()
  const draft: ImageUploadDraft = {
    upload: {
      ...target,
      uploadId: createRequestId().replaceAll('-', ''),
      fileName: imageFile.name,
      fileSize: imageFile.size,
      chunkSize: CHUNK_SIZE,
      totalChunks,
      fileHash,
      hashAlgorithm,
    },
    metadata: uploadMetadata(metadata),
    originalRegionCode,
  }
  remember(draft)
  const session = await beginImageUpload(draft.upload, signal)
  return transferAndSave(draft, session, imageFile, onProgress, signal)
}

async function transferAndSave(
  draft: ImageUploadDraft,
  session: ImageUploadSession,
  file?: File,
  onProgress?: ProgressHandler,
  signal?: AbortSignal,
): Promise<ImageUploadSession> {
  signal?.throwIfAborted()
  if (session.status === 'uploading') {
    if (!file) return session
    await uploadMissingChunks(file, session, draft.upload, onProgress, signal)
  } else if (session.status !== 'awaiting_confirmation') return session

  const { upload, metadata } = draft
  const data = buildFormData(metadata)
  data.append('uploadId', upload.uploadId)
  const image = await saveImage(taskId => upload.purpose === 'replace'
    ? updateImageRequest(upload.targetImageId, data, signal, taskId)
    : createImageRequest(data, signal, taskId), upload.totalChunks, onProgress, signal)
  const version = image.content_version
  if (!version || (upload.purpose === 'replace' && image.id !== upload.targetImageId)) {
    throw new AxiosError('暂时无法确认保存结果，请查看本次上传状态。', AxiosError.ERR_BAD_RESPONSE)
  }
  return {
    ...session,
    status: 'saved',
    resultImageId: image.id,
    resultContentVersion: version,
    resultState: 'current',
  }
}

export function createImage(input: CreateImageInput, options: AttemptOptions): Promise<ImageUploadSession> {
  return startImageUpload({ purpose: 'create' }, input, options)
}

export function replaceImage(
  imageId: number,
  input: EditImageInput & { imageFile: File },
  options: AttemptOptions,
): Promise<ImageUploadSession> {
  return startImageUpload({ purpose: 'replace', targetImageId: imageId }, input, options)
}

export class ImageUploadFileMismatch extends Error {
  constructor(fileName: string) {
    super(`所选文件与本次上传的 ${fileName} 不一致，请重新选择原文件。`)
  }
}

export async function resumeImageUpload(
  draft: ImageUploadDraft,
  metadata: Omit<EditImageInput, 'imageFile'>,
  file: File | undefined,
  { remember, onProgress, signal }: AttemptOptions,
): Promise<{ receipt: ImageUploadSession | null; savedByRequest: boolean }> {
  const { upload } = draft
  const current = await getImageUpload(upload, signal)
  signal?.throwIfAborted()
  if (current !== null && current.status !== 'uploading' && current.status !== 'awaiting_confirmation') {
    return { receipt: current, savedByRequest: false }
  }
  if (!file && current?.status !== 'awaiting_confirmation') return { receipt: current, savedByRequest: false }
  if (file) {
    if (file.name !== upload.fileName || file.size !== upload.fileSize) {
      throw new ImageUploadFileMismatch(upload.fileName)
    }
    reportProgress(onProgress, 'hashing', 0, upload.totalChunks)
    if (await calculateImageUploadHash(file, upload.chunkSize, upload.hashAlgorithm, signal) !== upload.fileHash) {
      throw new ImageUploadFileMismatch(upload.fileName)
    }
  }

  signal?.throwIfAborted()
  const updated = { ...draft, metadata: uploadMetadata(metadata) }
  remember(updated)
  // 选择文件或查询期间状态仍可能改变，用原绑定重新确认后再写入。
  const session = await beginImageUpload(upload, signal)
  const receipt = await transferAndSave(updated, session, file, onProgress, signal)
  return { receipt, savedByRequest: receipt.status === 'saved' && session.status !== 'saved' }
}

export function editImage(
  imageId: number,
  input: Omit<EditImageInput, 'imageFile'>,
  onProgress?: ProgressHandler,
  signal?: AbortSignal,
): Promise<ImageRecord> {
  reportProgress(onProgress, 'saving', 0, 0)
  signal?.throwIfAborted()
  return updateImageRequest(imageId, buildFormData(input), signal)
}
