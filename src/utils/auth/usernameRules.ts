import type { FormItemRule } from 'element-plus'

export const usernameHint = '去除首尾空格后为 1～50 个字符，例如「张明」。'

export function normalizeUsername(value: string) {
  // Keep the same whitespace boundaries as the account API's Python str.strip().
  // eslint-disable-next-line no-control-regex
  return value.replace(/^[\p{White_Space}\u001c-\u001f]+|[\p{White_Space}\u001c-\u001f]+$/gu, '')
}

export const usernameRules: FormItemRule[] = [
  { required: true, message: '请输入用户名', trigger: 'blur' },
  {
    validator: (_rule, value: string) => {
      const length = Array.from(normalizeUsername(value)).length
      if (length === 0) return new Error('请输入用户名')
      return length <= 50 || new Error('用户名最多为 50 个字符，请缩短后重试')
    },
    trigger: 'blur',
  },
]
