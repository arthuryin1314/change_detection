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
    const next = failure.data.auto_retry === true ? '系统会自动继续。' : retry
    return `${name}暂时打不开。${saved}${next}`
  }
  if (failure.status === 403) return '你没有权限查看这张分类图，请联系管理员。'
  if (failure.status === 404) return `暂时找不到${name}。${retry}`
  const reason = failure.message.replace(/[。！]$/, '')
  if (failure.kind === 'server') return `${reason}。`
  if (failure.kind === 'network') return `${name}未加载，请检查网络后点“${retryLabel}”。`
  if (failure.kind === 'timeout') return `${name}加载时间过长，请点“${retryLabel}”再试一次。`
  if (failure.kind === 'unknown' || failure.kind === 'invalid-response' || failure.kind === 'gateway'
    || (failure.status === 409 && failure.publicReason === undefined)) {
    return `${name}暂时打不开。${retry}`
  }
  return `${reason}。`
}
