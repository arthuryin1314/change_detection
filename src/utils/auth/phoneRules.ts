import type { FormItemRule } from 'element-plus'

export const phoneFormatRule: FormItemRule = {
  pattern: /^1[3-9]\d{9}$/,
  message: '手机号格式不正确，请输入有效的 11 位手机号',
  trigger: 'blur',
}
