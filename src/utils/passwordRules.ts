import type { FormItemRule } from 'element-plus'

export const loginPasswordRules: FormItemRule[] = [
  { required: true, message: '请输入密码', trigger: 'blur' },
  { min: 1, max: 128, message: '密码长度不能超过128位', trigger: 'blur' },
]

export const oldPasswordRules: FormItemRule[] = [
  { required: true, message: '请输入原密码', trigger: 'blur' },
  { min: 6, max: 128, message: '原密码长度应为6至128位', trigger: 'blur' },
]

export const newPasswordRules: FormItemRule[] = [
  { required: true, message: '请输入密码', trigger: 'blur' },
  { min: 6, max: 128, message: '密码长度应为6至128位', trigger: 'blur' },
  { pattern: /[A-Za-z]/, message: '密码必须包含字母和数字', trigger: 'blur' },
  { pattern: /\d/, message: '密码必须包含字母和数字', trigger: 'blur' },
]
