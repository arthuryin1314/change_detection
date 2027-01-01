import { AxiosError } from 'axios'
import { trackHeavyTask } from '@/api/heavyTask/status'
import { createImage as createImageRequest, updateImage as updateImageRequest } from '@/api/image/catalog'
import { beginImageUpload, getImageUpload, setImageUploadPaused } from '@/api/image/uploads'
import type {
  CreateImageInput,
  EditImageInput,
  ImageRecord,
} from '@/types/image/catalog'
import type {
  ImageUploadDraft,
  ImageUploadMetadata,
  ImageUploadProgress,
  ImageUploadSession,
  ImageUploadTarget,
} from '@/types/image/uploads'
import { createRequestId } from '@/utils/http/requestId'
import { calculateImageUploadHash } from './imageUploadFingerprint'
import { uploadMissingImageChunks, type ImageUploadTransferOptions } from './imageUploadTransfer'

export type {
  CreateImageInput,
  EditImageInput,
  ImageMetadata,
} from '@/types/image/catalog'
export type { ImageUploadProgress } from '@/types/image/uploads'

const CHUNK_SIZE = 10 * 1024 * 1024
type ProgressHandler = (progress: ImageUploadProgress) => void
type AttemptOptions = ImageUploadTransferOptions & {
  remember: (draft: ImageUploadDraft) => void
  originalRegionCode?: string
  continuePaused?: boolean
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
  onProgress?: ProgressHandler,
  signal?: AbortSignal,
): Promise<ImageRecord> {
  onProgress?.({ phase: 'saving' })
  signal?.throwIfAborted()
  return trackHeavyTask(
    write,
    onProgress && (taskStatus => onProgress({ phase: 'saving', taskStatus })),
    signal,
  )
}

function uploadMetadata(input: Omit<EditImageInput, 'imageFile'>): ImageUploadMetadata {
  return { ...input, captureDate: formatDate(input.captureDate) }
}

async function startImageUpload(
  target: ImageUploadTarget,
  input: EditImageInput & { imageFile: File },
  options: AttemptOptions,
): Promise<ImageUploadSession> {
  const { remember, onProgress, signal, originalRegionCode } = options
  signal?.throwIfAborted()
  const { imageFile, ...metadata } = input
  if (imageFile.size === 0) throw new Error('请选择非空的 TIFF 影像文件。')
  const totalChunks = Math.ceil(imageFile.size / CHUNK_SIZE)
  onProgress?.({ phase: 'hashing' })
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
  return transferAndSave(draft, session, imageFile, options)
}

async function transferAndSave(
  draft: ImageUploadDraft,
  session: ImageUploadSession,
  file: File | undefined,
  options: ImageUploadTransferOptions,
): Promise<ImageUploadSession> {
  const { onProgress, onReceipt, signal } = options
  signal?.throwIfAborted()
  if (session.status !== 'uploading' && session.status !== 'awaiting_confirmation') return session
  onReceipt?.(session)
  const confirmed = session.status === 'uploading' && file !== undefined
    ? await uploadMissingImageChunks(file, session, draft.upload, options)
    : session
  if (confirmed.status !== 'awaiting_confirmation') return confirmed

  const { upload, metadata } = draft
  const data = buildFormData(metadata)
  data.append('uploadId', upload.uploadId)
  const image = await saveImage(taskId => upload.purpose === 'replace'
    ? updateImageRequest(upload.targetImageId, data, signal, taskId)
    : createImageRequest(data, signal, taskId), onProgress, signal)
  const version = image.content_version
  if (!version || (upload.purpose === 'replace' && image.id !== upload.targetImageId)) {
    throw new AxiosError('暂时无法确认保存结果，请查看本次上传状态。', AxiosError.ERR_BAD_RESPONSE)
  }
  return {
    ...confirmed,
    expiresAt: null,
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
  target: { id: number; version: string },
  input: EditImageInput & { imageFile: File },
  options: AttemptOptions,
): Promise<ImageUploadSession> {
  return startImageUpload({ purpose: 'replace', targetImageId: target.id, targetImageVersion: target.version }, input, options)
}

export class ImageUploadFileMismatch extends Error {
  constructor(fileName: string) {
    super(`所选文件与本次上传的 ${fileName} 不一致，请重新选择原文件。`)
  }
}

export class ImageReplacementVersionUnknown extends Error {}

export async function resumeImageUpload(
  draft: ImageUploadDraft,
  metadata: Omit<EditImageInput, 'imageFile'>,
  file: File | undefined,
  options: AttemptOptions,
): Promise<{ receipt: ImageUploadSession | null; savedByRequest: boolean }> {
  const { remember, onProgress, signal, continuePaused } = options
  const { upload } = draft
  const current = await getImageUpload(upload, signal)
  signal?.throwIfAborted()
  const paused = current?.status === 'paused' && continuePaused === true
  if (current !== null && current.status !== 'uploading' && current.status !== 'awaiting_confirmation' && !paused) {
    return { receipt: current, savedByRequest: false }
  }
  if (upload.purpose === 'replace' && upload.targetImageVersion === undefined) {
    throw new ImageReplacementVersionUnknown()
  }
  if (!file && current?.status !== 'awaiting_confirmation' && !(paused && current.uploadedBytes === current.fileSize)) {
    return { receipt: current, savedByRequest: false }
  }
  if (file) {
    if (file.name !== upload.fileName || file.size !== upload.fileSize) {
      throw new ImageUploadFileMismatch(upload.fileName)
    }
    onProgress?.({ phase: 'hashing' })
    if (await calculateImageUploadHash(file, upload.chunkSize, upload.hashAlgorithm, signal) !== upload.fileHash) {
      throw new ImageUploadFileMismatch(upload.fileName)
    }
  }

  signal?.throwIfAborted()
  const updated = { ...draft, metadata: uploadMetadata(metadata) }
  remember(updated)
  // 选择文件或查询期间状态仍可能改变，用原绑定重新确认后再写入。
  const bound = await beginImageUpload(upload, signal)
  const session = paused && bound.status === 'paused' ? await setImageUploadPaused(upload, false, signal) : bound
  const receipt = await transferAndSave(updated, session, file, options)
  return { receipt, savedByRequest: receipt.status === 'saved' && session.status !== 'saved' }
}

export function editImage(
  imageId: number,
  input: Omit<EditImageInput, 'imageFile'>,
  onProgress?: ProgressHandler,
  signal?: AbortSignal,
): Promise<ImageRecord> {
  onProgress?.({ phase: 'saving' })
  signal?.throwIfAborted()
  return updateImageRequest(imageId, buildFormData(input), signal)
}
