import SparkMD5 from 'spark-md5'
import type { ImageUploadHashAlgorithm } from '@/types/image/uploads'

type HashLayout = { chunkSize: number; hashAlgorithm: ImageUploadHashAlgorithm }

export type PreparedImageUploadHash = HashLayout & {
  file: File
  result: Promise<string | null>
}

export function newImageUploadHashLayout(): HashLayout {
  return { chunkSize: 32 * 1024 * 1024, hashAlgorithm: crypto.subtle ? 'sha256-parts-v1' : 'md5' }
}

export function prepareImageUploadHash(file: File, layout: HashLayout, signal: AbortSignal): PreparedImageUploadHash {
  const { chunkSize, hashAlgorithm } = layout
  // A preparation failure is retried through the normal submission path.
  const result = calculateImageUploadHash(file, chunkSize, hashAlgorithm, signal).catch(() => null)
  return { file, chunkSize, hashAlgorithm, result }
}

export async function imageUploadHash(
  file: File, { chunkSize, hashAlgorithm }: HashLayout, prepared?: PreparedImageUploadHash, signal?: AbortSignal,
): Promise<string> {
  signal?.throwIfAborted()
  if (prepared?.file === file && prepared.chunkSize === chunkSize && prepared.hashAlgorithm === hashAlgorithm) {
    // A paused submission can stop waiting without discarding the selected file's preparation.
    const result = await new Promise<string | null>((resolve, reject) => {
      const abort = () => reject(signal?.reason)
      signal?.addEventListener('abort', abort, { once: true })
      void prepared.result.then(resolve, reject).finally(() => signal?.removeEventListener('abort', abort))
    })
    signal?.throwIfAborted()
    if (result !== null) return result
  }
  return calculateImageUploadHash(file, chunkSize, hashAlgorithm, signal)
}

export async function calculateImageUploadHash(
  file: File, chunkSize: number, algorithm: ImageUploadHashAlgorithm, signal?: AbortSignal,
): Promise<string> {
  signal?.throwIfAborted()
  const totalChunks = Math.ceil(file.size / chunkSize)
  if (algorithm === 'md5') {
    const md5 = new SparkMD5.ArrayBuffer()
    // MD5 covers the whole file; smaller reads keep synchronous JS work short.
    const readSize = Math.min(chunkSize, 2 * 1024 * 1024)
    for (let offset = 0; offset < file.size; offset += readSize) {
      const part = await file.slice(offset, offset + readSize).arrayBuffer()
      signal?.throwIfAborted()
      md5.append(part)
    }
    return md5.end()
  }

  const subtle = crypto.subtle
  if (!subtle) throw new Error('此浏览器环境暂时无法核对本次上传的文件，请在原浏览器地址继续。')
  const digestSize = 32
  const leaves = new Uint8Array(totalChunks * digestSize)
  const maxInFlightBytes = 128 * 1024 * 1024
  const workers = Math.min(totalChunks, 2, Math.max(1, Math.floor(maxInFlightBytes / chunkSize)))
  let next = 0
  async function hashParts(): Promise<void> {
    try {
      while (next < totalChunks) {
        signal?.throwIfAborted()
        const index = next++
        const part = await file.slice(index * chunkSize, (index + 1) * chunkSize).arrayBuffer()
        signal?.throwIfAborted()
        const digest = await subtle.digest('SHA-256', part)
        signal?.throwIfAborted()
        leaves.set(new Uint8Array(digest), index * digestSize)
      }
    } catch (error) {
      next = totalChunks
      throw error
    }
  }
  const results = await Promise.allSettled(Array.from({ length: workers }, hashParts))
  const failed = results.find(result => result.status === 'rejected')
  if (failed !== undefined) throw failed.reason

  const hash = new Uint8Array(await subtle.digest('SHA-256', leaves))
  signal?.throwIfAborted()
  return Array.from(hash, byte => byte.toString(16).padStart(2, '0')).join('')
}
