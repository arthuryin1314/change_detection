let phone = ''

export function prefillRecoveryPhone(telNum: string) {
  phone = telNum
}

export function takeRecoveryPhone(): string {
  const telNum = phone
  phone = ''
  return telNum
}
