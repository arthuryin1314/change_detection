import type { ImageRecord } from '@/types/image/catalog'
import { sameImageContent } from './selection'

export function imageMapPublishing(image: ImageRecord | null): image is ImageRecord & { map_status: 'pending' | 'publishing' } {
  return image?.map_status === 'pending' || image?.map_status === 'publishing'
}

export function imageMapChanged(previous: ImageRecord | null, next: ImageRecord | null): boolean {
  return previous?.layer_name !== next?.layer_name || previous?.map_error !== next?.map_error
    || imageMapPublishing(previous) !== imageMapPublishing(next)
}

export function preserveTerminalImageMap(previous: ImageRecord | null, incoming: ImageRecord): ImageRecord {
  if (previous?.map_status === undefined || imageMapPublishing(previous)
    || !imageMapPublishing(incoming) || !sameImageContent(previous, incoming)) return incoming

  // A fetch started before publication finished may return after the final status.
  const { map_status, map_error, layer_name, wms_url } = previous
  return { ...incoming, map_status, map_error, layer_name, wms_url }
}
