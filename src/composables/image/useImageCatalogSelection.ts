import {
  onActivated, onBeforeUnmount, onDeactivated, onMounted, shallowRef, watch, watchEffect,
} from 'vue'
import { ElMessage } from 'element-plus'
import { getImageDetails } from '@/api/image/catalog'
import { useImageCatalogStore, type ImageCatalogNotice } from '@/stores/imageCatalog'
import { useUsersStore } from '@/stores/users'
import type { ImageRecord } from '@/types/image/catalog'
import { imageSelectionInvalidation } from '@/utils/image/selection'

export function useImageCatalogSelection<Side extends string>(
  sides: readonly Side[],
  selected: (side: Side) => ImageRecord | null,
  replace: (side: Side, image: ImageRecord | null) => void,
  invalidate?: (side: Side, reason: string) => void,
) {
  const catalog = useImageCatalogStore()
  const users = useUsersStore()
  const session = users.sessionVersion
  const active = shallowRef(false)
  const handled = new WeakMap<ImageRecord, ImageCatalogNotice>()
  const pending = new Set<ImageCatalogNotice>()

  function acceptSelection(image: ImageRecord): void {
    const notice = catalog.changes.get(image.id)
    if (notice?.kind === 'updated') handled.set(image, notice)
  }

  async function refreshImage(id: number, notice: ImageCatalogNotice): Promise<void> {
    pending.add(notice)
    const image = await getImageDetails(id).catch(() => null)
    pending.delete(notice)
    if (!image || !active.value || users.sessionVersion !== session
      || catalog.changes.get(id) !== notice) return

    // 请求期间可能交换了左右图，按回包时的位置更新。
    handled.set(image, notice)
    let warning: string | null = null
    for (const side of sides) {
      const current = selected(side)
      if (current?.id !== id) continue
      const previousNotice = handled.get(current)
      if (previousNotice === notice) continue
      const replaced = notice.replacementRevision > (previousNotice?.replacementRevision ?? 0)
      const reason = imageSelectionInvalidation(current, image, replaced)
      replace(side, reason === null ? image : null)
      // The consumer can combine this reply with fresher fields from its selection.
      const accepted = selected(side)
      if (accepted?.id === id) handled.set(accepted, notice)
      warning ??= reason
    }
    if (warning !== null) ElMessage.warning(warning)
  }

  onMounted(() => { active.value = true })
  onActivated(() => { active.value = true })
  onDeactivated(() => { active.value = false })
  onBeforeUnmount(() => { active.value = false })

  if (invalidate !== undefined) {
    watch(() => catalog.revision, revision => {
      if (users.sessionVersion !== session) return
      for (const side of sides) {
        const image = selected(side)
        if (image === null) continue
        const notice = catalog.changes.get(image.id)
        if (notice?.kind === 'deleted') {
          invalidate(side, `“${image.image_name}”已删除，请重新选择影像。`)
        } else if (notice?.replacementRevision === revision) {
          invalidate(side, `“${image.image_name}”的原图已替换，请重新选择。`)
        }
      }
    }, { flush: 'sync' })
  }

  watchEffect(() => {
    if (!active.value || users.sessionVersion !== session) return
    for (const side of sides) {
      const image = selected(side)
      if (image === null) continue
      const notice = catalog.changes.get(image.id)
      if (notice?.kind === 'deleted') replace(side, null)
      if (notice?.kind === 'updated' && handled.get(image) !== notice && !pending.has(notice)) {
        void refreshImage(image.id, notice)
      }
    }
  })

  return acceptSelection
}
