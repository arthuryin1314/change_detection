import SparkMD5 from 'spark-md5'
import {
  beginImageUpload,
  createImage as createImageRequest,
  updateImage as updateImageRequest,
  uploadImageChunk,
} from '@/api/image/catalog'
import type {
  CreateImageInput,
  EditImageInput,
  ImageMetadata,
  ImageRecord,
  ImageUploadProgress,
  ImageUploadSession,
} from '@/types/image/catalog'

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
): void {
  onProgress?.({
    phase,
    percentage: phase === 'saving'
      ? 100
      : Math.round((uploadedChunks / totalChunks) * 100) || 0,
    uploadedChunks,
    totalChunks,
  })
}

async function calculateHash(file: File): Promise<string> {
  const spark = new SparkMD5.ArrayBuffer()
  const totalChunks = Math.ceil(file.size / CHUNK_SIZE)
  for (let index = 0; index < totalChunks; index += 1) {
    const start = index * CHUNK_SIZE
    const buffer = await file.slice(start, Math.min(start + CHUNK_SIZE, file.size)).arrayBuffer()
    spark.append(buffer)
  }
  return spark.end()
}

async function uploadChunkWithRetry(uploadId: string, index: number, chunk: Blob): Promise<void> {
  for (let attempt = 0; attempt <= CHUNK_RETRIES; attempt += 1) {
    try {
      await uploadImageChunk(uploadId, index, chunk)
      return
    } catch (error) {
      if (attempt === CHUNK_RETRIES) throw error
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
): Promise<ImageUploadSession> {
  const totalChunks = Math.ceil(file.size / CHUNK_SIZE)
  reportProgress(onProgress, 'hashing', 0, totalChunks)
  const fileHash = await calculateHash(file)
  const session = await beginImageUpload({
    fileName: file.name,
    fileSize: file.size,
    chunkSize: CHUNK_SIZE,
    totalChunks,
    fileHash,
  })
  const uploaded = new Set(session.uploadedChunks)
  let uploadedCount = uploaded.size
  reportProgress(onProgress, 'uploading', uploadedCount, session.totalChunks)

  const pending = Array.from(
    { length: session.totalChunks },
    (_, index) => index,
  ).filter(index => !uploaded.has(index))

  await runChunkUploads(pending, async index => {
    const start = index * CHUNK_SIZE
    const chunk = file.slice(start, Math.min(start + CHUNK_SIZE, file.size))
    await uploadChunkWithRetry(session.uploadId, index, chunk)
    uploadedCount += 1
    reportProgress(onProgress, 'uploading', uploadedCount, session.totalChunks)
  })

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

export async function createImage(
  input: CreateImageInput,
  onProgress?: ProgressHandler,
): Promise<ImageRecord> {
  const session = await uploadFile(input.imageFile, onProgress)
  const data = buildFormData(input)
  data.append('uploadId', session.uploadId)
  appendBoundaryFiles(data, input.boundaryFiles)
  reportProgress(onProgress, 'saving', session.totalChunks, session.totalChunks)
  return createImageRequest(data)
}

export async function editImage(
  imageId: number,
  input: EditImageInput,
  onProgress?: ProgressHandler,
): Promise<ImageRecord> {
  const session = input.imageFile
    ? await uploadFile(input.imageFile, onProgress)
    : undefined
  const data = buildFormData(input)
  if (session) data.append('uploadId', session.uploadId)
  if (input.boundaryFiles) appendBoundaryFiles(data, input.boundaryFiles)
  reportProgress(
    onProgress,
    'saving',
    session?.totalChunks ?? 0,
    session?.totalChunks ?? 0,
  )
  return updateImageRequest(imageId, data)
}
