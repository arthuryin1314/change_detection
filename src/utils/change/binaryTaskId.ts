export function isBinaryChangeTaskId(value: string): boolean {
  return value.length === 32 && !/[^0-9a-f]/.test(value)
}
