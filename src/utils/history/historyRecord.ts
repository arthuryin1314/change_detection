const completionDateFormat = new Intl.DateTimeFormat('zh-CN', {
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false,
})

export function formatHistoryCompletionTime(value: string | null): string {
  return value === null ? '完成时间未记录' : completionDateFormat.format(new Date(value))
}

export function historyRecordMetadata(id: string | number, completedAt: string | null): string {
  const recordNumber = typeof id === 'string' && id.length > 8 ? `…${id.slice(-8)}` : id
  const completion = formatHistoryCompletionTime(completedAt)
  return `记录号 #${recordNumber} · ${completedAt === null ? completion : `完成于 ${completion}`}`
}
