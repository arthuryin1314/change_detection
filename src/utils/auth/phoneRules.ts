import type { FormItemRule } from 'element-plus'

export const phoneFormatHint = '11 位手机号，例如 13800000000。'
export const smsCodeHint = '输入短信中的 6 位数字验证码。'

export const phoneFormatRule: FormItemRule = {
  pattern: /^1[3-9]\d{9}$/,
  message: '手机号格式不正确，请输入有效的 11 位手机号',
  trigger: 'blur',
}
