import SparkMD5 from 'spark-md5'
import type { ImageUploadHashAlgorithm } from '@/types/image/uploads'

export async function calculateImageUploadHash(
  file: File, chunkSize: number, algorithm: ImageUploadHashAlgorithm, signal?: AbortSignal,
): Promise<string> {
  const totalChunks = Math.ceil(file.size / chunkSize)
  if (algorithm === 'md5') {
    const md5 = new SparkMD5.ArrayBuffer()
    for (let index = 0; index < totalChunks; index++) {
      const part = await file.slice(index * chunkSize, (index + 1) * chunkSize).arrayBuffer()
      signal?.throwIfAborted()
      md5.append(part)
    }
    return md5.end()
  }

  const subtle = crypto.subtle
  if (!subtle) throw new Error('此浏览器环境暂时无法核对本次上传的文件，请在原浏览器地址继续。')
  const digestSize = 32
  const leafs = new Uint8Array(totalChunks * digestSize)
  for (let index = 0; index < totalChunks; index++) {
    const part = await file.slice(index * chunkSize, (index + 1) * chunkSize).arrayBuffer()
    signal?.throwIfAborted()
    const digest = await subtle.digest('SHA-256', part)
    signal?.throwIfAborted()
    leafs.set(new Uint8Array(digest), index * digestSize)
  }
  const hash = new Uint8Array(await subtle.digest('SHA-256', leafs))
  return Array.from(hash, byte => byte.toString(16).padStart(2, '0')).join('')
}
