import type { BinaryChangeRasterStatus } from '@/types/change/binary'

export function isUnavailableBinaryRasterStatus(
  status: string | undefined,
): status is Exclude<BinaryChangeRasterStatus, 'available'> {
  return status === 'temporarily_unreadable' || status === 'pending_verification' || status === 'missing' || status === 'corrupt'
}
