import type { ImageRecord } from '@/types/image/catalog'

export function isImageContentVersion(value: unknown): value is string {
  return typeof value === 'string' && /^[a-f0-9]{32}$/u.test(value)
}

export function sameImageContent(first: ImageRecord | null, second: ImageRecord | null): boolean {
  return first?.id === second?.id && (first?.content_version ?? null) === (second?.content_version ?? null)
}

export function imageSelectionInvalidation(previous: ImageRecord, updated: ImageRecord, replaced: boolean): string | null {
  const oldVersion = previous.content_version
  const newVersion = updated.content_version
  if (previous.id !== updated.id) return null
  if (oldVersion != null && newVersion === null) {
    return `“${updated.image_name}”的原图暂时无法核实，请核对后重新选择。`
  }
  const versionChanged = oldVersion != null && newVersion != null ? oldVersion !== newVersion : replaced
  return versionChanged ? `“${updated.image_name}”的原图已替换，请重新选择。` : null
}
