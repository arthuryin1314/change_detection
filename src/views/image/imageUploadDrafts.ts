import type { ImageUploadDraft } from '@/types/image/uploads'
import { isRecord } from '@/utils/http/apiError'
import { isImageContentVersion } from '@/utils/image/selection'
import { isImageUploadId } from '@/utils/image/uploadId'

const storagePrefix = 'change-detection:image-upload:'

function ownerPrefix(userId: number): string {
  return `${storagePrefix}${userId}:`
}

function draftKey(userId: number, uploadId: string): string {
  return `${ownerPrefix(userId)}${uploadId}`
}

function positiveInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0
}

function isOptionalString(value: unknown): boolean {
  return value === undefined || typeof value === 'string'
}

function isUploadDraft(value: unknown, uploadId: string): value is ImageUploadDraft {
  if (!isRecord(value) || !isRecord(value.upload) || !isRecord(value.metadata)) return false
  const { upload, metadata } = value
  return isImageUploadId(uploadId) && upload.uploadId === uploadId
    && (upload.purpose === 'create' && upload.targetImageId === undefined && upload.targetImageVersion === undefined
      || upload.purpose === 'replace' && positiveInteger(upload.targetImageId)
        && (upload.targetImageVersion === undefined || isImageContentVersion(upload.targetImageVersion)))
    && typeof upload.fileName === 'string' && upload.fileName.length > 0
    && positiveInteger(upload.fileSize) && positiveInteger(upload.chunkSize)
    && upload.totalChunks === Math.ceil(upload.fileSize / upload.chunkSize)
    && typeof upload.fileHash === 'string'
    && (upload.hashAlgorithm === 'md5' && /^[a-f0-9]{32}$/u.test(upload.fileHash)
      || upload.hashAlgorithm === 'sha256-parts-v1' && /^[a-f0-9]{64}$/u.test(upload.fileHash))
    && [metadata.imageName, metadata.resolutionX, metadata.resolutionY, metadata.captureDate, metadata.satellite, metadata.imageType]
      .every(field => typeof field === 'string')
    && isOptionalString(metadata.regionCode) && isOptionalString(metadata.regionVersion)
    && isOptionalString(value.originalRegionCode)
}

export function listImageUploadDrafts(userId: number): ImageUploadDraft[] {
  const prefix = ownerPrefix(userId)
  const drafts: ImageUploadDraft[] = []
  try {
    const storage = globalThis.localStorage
    for (let index = 0; index < storage.length; index++) {
      const key = storage.key(index)
      if (!key?.startsWith(prefix)) continue
      const stored = storage.getItem(key)
      if (stored === null) continue
      try {
        const draft: unknown = JSON.parse(stored)
        if (isUploadDraft(draft, key.slice(prefix.length))) drafts.push(draft)
      } catch (error) {
        // Ignore this damaged record and keep the owner's other records available.
        if (!(error instanceof SyntaxError)) throw error
      }
    }
  } catch {
    // Upload initiation reports unavailable storage before it sends a request.
    return []
  }
  return drafts
}

export function saveImageUploadDraft(userId: number, draft: ImageUploadDraft): void {
  try {
    globalThis.localStorage.setItem(draftKey(userId, draft.upload.uploadId), JSON.stringify(draft))
  } catch (error) {
    throw new Error('此浏览器暂时无法保留上传记录，请检查浏览器存储后再试。', { cause: error })
  }
}

export function forgetImageUploadDraft(userId: number, uploadId: string): void {
  try {
    globalThis.localStorage.removeItem(draftKey(userId, uploadId))
  } catch {
    // The authoritative receipt can still be read if this draft appears later.
  }
}
