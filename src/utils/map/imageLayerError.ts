export function imageLayerLoadError(action: string): string {
  const reason = typeof navigator !== 'undefined' && navigator.onLine === false
    ? '网络连接中断，影像暂时无法显示。'
    : '影像暂时无法显示。'
  return `${reason}已保留所选影像，请检查网络后点击“${action}”。`
}
