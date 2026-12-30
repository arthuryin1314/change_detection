export function isBinaryChangeTaskId(value: string): boolean {
  return value.length === 32 && !/[^0-9a-f]/.test(value)
}

export function isBinaryChangeRequestId(value: string): boolean {
  return value.length === 36 && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(value)
}
