import type { ImageRecord } from '@/types/image/catalog'

export function imageSelectionInvalidation(previous: ImageRecord, updated: ImageRecord): string | null {
  const oldVersion = previous.content_version
  const newVersion = updated.content_version
  if (previous.id !== updated.id || oldVersion === undefined || newVersion === undefined || oldVersion === newVersion) {
    return null
  }
  if (newVersion === null) return `“${updated.image_name}”的原图暂时无法核实，请核对后重新选择。`
  if (oldVersion === null) return `“${updated.image_name}”的原图版本已核实，请重新选择。`
  return `“${updated.image_name}”的原图已替换，请重新选择。`
}
