import ImageStatic from 'ol/source/ImageStatic.js'
import type { RenderIdentificationResultParams } from '@/types/identification/results'
import { getRequestError } from '@/utils/http/apiError'

export interface ClassificationRenderGrid {
  crs: string
  bounds: [number, number, number, number]
}

export function buildClassificationRenderParams(
  grid: ClassificationRenderGrid,
  size: { width: number; height: number },
  classes: number[],
): RenderIdentificationResultParams {
  return {
    bbox: grid.bounds.join(','),
    srs: grid.crs,
    width: size.width,
    height: size.height,
    classes,
  }
}

export function createClassificationImageSource(url: string, grid: ClassificationRenderGrid): ImageStatic {
  return new ImageStatic({
    url,
    imageExtent: grid.bounds,
    projection: grid.crs,
    interpolate: false,
  })
}

export function classificationRenderError(error: unknown, name: string, retryLabel = '重试分类图'): string | null {
  const failure = getRequestError(error, `暂时无法打开${name}`, 'map')
  if (failure.notified || failure.kind === 'cancelled') return null
  if (failure.kind === 'session-expired') return failure.message
  const retry = `请稍后点“${retryLabel}”。`
  if (failure.data?.error_code === 'RESOURCE_BUSY') {
    const saved = failure.data.status === 'SUCCEEDED' ? '识别结果已保存。' : ''
    if (failure.data.auto_retry === true) return `${saved}${name}暂时打不开，系统会自动重试，请稍候。`
    if (saved) return `${saved}${name}暂时打不开，${retry}`
    return `${name}暂时打不开。${retry}`
  }
  if (failure.status === 403) return '当前账号没有权限查看这张分类图。'
  if (failure.status === 404) return `暂时找不到${name}。${retry}`
  const reason = failure.message.replace(/[。！]$/, '')
  if (failure.kind === 'server') return `${reason}。`
  if (failure.kind === 'network') return `网络已断开，${name}暂时打不开。网络恢复后，请点“${retryLabel}”。`
  if (failure.kind === 'timeout') return `${name}加载超时，请点“${retryLabel}”。`
  if (failure.kind === 'unknown' || failure.kind === 'invalid-response' || failure.kind === 'gateway'
    || (failure.status === 409 && failure.publicReason === undefined)) {
    return `${name}暂时打不开。${retry}`
  }
  return `${reason}。`
}
