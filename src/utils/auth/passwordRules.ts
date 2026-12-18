import type { FormItemRule } from 'element-plus'

export const newPasswordHint = '6～20 位，须包含英文字母和数字，字母大小写均可。'

export const loginPasswordRules: FormItemRule[] = [
  { required: true, message: '请输入密码', trigger: 'blur' },
  { min: 1, max: 128, message: '密码长度不能超过128位', trigger: 'blur' },
]

export const oldPasswordRules: FormItemRule[] = [
  { required: true, message: '请输入原密码', trigger: 'blur' },
  { max: 128, message: '原密码长度不能超过128位', trigger: 'blur' },
]

export const newPasswordRules: FormItemRule[] = [
  { required: true, message: '请输入密码', trigger: 'blur' },
  { min: 6, max: 20, message: '密码长度应为6至20位', trigger: 'blur' },
  { pattern: /[A-Za-z]/, message: '密码须包含英文字母和数字', trigger: 'blur' },
  { pattern: /[0-9]/, message: '密码须包含英文字母和数字', trigger: 'blur' },
]
