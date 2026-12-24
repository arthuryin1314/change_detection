import type { FormItemRule } from 'element-plus'

export const passwordLengthHint = '6～20 位。'
export const newPasswordHint = '6～20 位，须包含英文字母和数字，可以使用特殊字符。'

const passwordLengthRule: FormItemRule = {
  validator: (_rule, value: string) => {
    const length = Array.from(value).length
    return (length >= 6 && length <= 20) || new Error('密码长度应为6至20位')
  },
  trigger: 'blur',
}

export const loginPasswordRules: FormItemRule[] = [
  { required: true, message: '请输入密码', trigger: 'blur' },
  passwordLengthRule,
]

export const oldPasswordRules: FormItemRule[] = [
  { required: true, message: '请输入原密码', trigger: 'blur' },
  passwordLengthRule,
]

export const newPasswordRules: FormItemRule[] = [
  { required: true, message: '请输入密码', trigger: 'blur' },
  passwordLengthRule,
  { pattern: /[A-Za-z]/, message: '密码须包含英文字母和数字', trigger: 'blur' },
  { pattern: /[0-9]/, message: '密码须包含英文字母和数字', trigger: 'blur' },
]
