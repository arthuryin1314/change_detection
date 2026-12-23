import ImageStatic from 'ol/source/ImageStatic.js'
import type { RenderIdentificationResultParams } from '@/types/identification/results'
import { getApiErrorResponseMessage, getRequestError } from '@/utils/http/apiError'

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

export function classificationRenderError(error: unknown, name: string): string | null {
  const failure = getRequestError(error, `暂时无法打开${name}`, 'map')
  if (failure.notified || failure.kind === 'cancelled') return null
  if (failure.kind === 'session-expired') return failure.message
  if (failure.data?.error_code === 'RESOURCE_BUSY') {
    const next = failure.data.auto_retry === true ? '系统会自动继续。' : '请稍后手动重试。'
    return `${name}正在使用中，结果已保留。${next}`
  }
  if (failure.status === 403) return '你没有权限查看这张分类图，请联系管理员。'
  if (failure.status === 404) return '这张分类图暂时无法找到，请刷新结果后再查看。'
  const reason = failure.message.replace(/[。！]$/, '')
  if (failure.kind === 'server') return `${reason}。`
  if (failure.kind === 'network') return `${name}未加载，请检查网络后重试。`
  if (failure.kind === 'timeout') return `打开${name}等候超时，请重试。`
  if (failure.kind === 'unknown' || (failure.status === 409 &&
      (failure.kind !== 'business' || getApiErrorResponseMessage(error) === undefined))) {
    return `暂时无法打开${name}，请稍后重试。`
  }
  return `${reason}。`
}
