export function imageLayerLoadError(action: string): string {
  const offline = typeof navigator !== 'undefined' && navigator.onLine === false
  const reason = offline ? '网络连接中断，影像暂时无法显示。' : '这张影像暂时无法显示。'
  const recovery = offline ? '网络恢复后请点' : '请点'
  return `${reason}所选影像仍保留。${recovery}“${action}”。`
}
