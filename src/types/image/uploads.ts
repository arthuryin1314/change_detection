import type { HeavyTaskStatus } from '@/types/heavyTask/status'
import type { EditImageInput } from '@/types/image/catalog'

export interface ImageUploadProgress {
  phase: 'hashing' | 'uploading' | 'saving'
  taskStatus?: HeavyTaskStatus | null
}

export type ImageUploadTarget = { purpose: 'create' }
  | { purpose: 'replace'; targetImageId: number; targetImageVersion?: string }
export type ImageUploadHashAlgorithm = 'md5' | 'sha256-parts-v1'

export type BeginImageUploadInput = ImageUploadTarget & {
  uploadId: string
  fileName: string
  fileSize: number
  chunkSize: number
  totalChunks: number
  fileHash: string
  hashAlgorithm: ImageUploadHashAlgorithm
}

export type ImageUploadMetadata = Omit<EditImageInput, 'imageFile' | 'captureDate'> & { captureDate: string }

export interface ImageUploadDraft {
  upload: BeginImageUploadInput
  metadata: ImageUploadMetadata
  // 原区域未随替换提交时，恢复表单仍需要显示该区域。
  originalRegionCode?: string
}

export type ImageUploadResultState = 'current' | 'replaced' | 'deleted'

export type ImageUploadSession = {
  uploadId: string
  purpose: ImageUploadTarget['purpose']
  targetImageId: number | null
  uploadedChunks: number[]
  totalChunks: number
  uploadedBytes: number
  fileSize: number
  expiresAt: string | null
} & (
  { status: 'saved'; resultImageId: number; resultContentVersion: string; resultState: ImageUploadResultState }
  | { status: 'uploading' | 'paused' | 'awaiting_confirmation' | 'processing' | 'cancelled' | 'expired'; resultImageId: null; resultContentVersion: null }
)
