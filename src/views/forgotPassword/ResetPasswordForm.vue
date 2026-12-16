<script setup lang="ts">
import { onScopeDispose, reactive, shallowRef, useTemplateRef } from 'vue'
import { isAxiosError } from 'axios'
import type { FormInstance, FormRules } from 'element-plus'
import { resetPassword } from '@/api/users'
import PasswordHint from '@/components/PasswordHint.vue'
import { getApiErrorMessage } from '@/utils/apiError'
import type { ApiErrorPayload } from '@/utils/apiError'
import { newPasswordRules } from '@/utils/passwordRules'

const { telNum, token, expiresAt } = defineProps<{ telNum: string; token: string; expiresAt: number }>()
const emit = defineEmits<{ reverify: [message?: string]; saved: [] }>()

const form = reactive({ password: '', confirmation: '' })
const resetForm = useTemplateRef<FormInstance>('resetForm')
const rules: FormRules<typeof form> = {
  password: newPasswordRules,
  confirmation: [
    { required: true, message: '请再次输入新密码', trigger: 'blur' },
    { validator: (_rule, value) => value === form.password || new Error('两次输入的密码不一致'), trigger: 'blur' },
  ],
}
const saving = shallowRef(false)
const saveError = shallowRef('')
const showPassword = shallowRef(false)
const showConfirmation = shallowRef(false)
const expiredMessage = '重置授权已过期，请重新获取验证码并验证。'
let active = true

const expiration = setTimeout(() => {
  if (!saving.value) emit('reverify', expiredMessage)
}, Math.max(0, expiresAt - Date.now()))
onScopeDispose(() => {
  active = false
  clearTimeout(expiration)
  form.password = ''
  form.confirmation = ''
})

async function savePassword() {
  if (saving.value) return
  saving.value = true
  saveError.value = ''
  try {
    const valid = await resetForm.value?.validate(() => {})
    if (!active) return
    if (Date.now() >= expiresAt) {
      emit('reverify', expiredMessage)
      return
    }
    if (!valid) return

    await resetPassword({ telNum, reset_token: token, password: form.password })
    if (active) {
      form.password = ''
      form.confirmation = ''
      emit('saved')
    }
  } catch (cause) {
    if (!isAxiosError<ApiErrorPayload & { data?: { error_code?: string } }>(cause)) throw cause
    if (!active) return
    const message = getApiErrorMessage(cause.response ? cause : null, '修改密码失败，请重试')
    if (cause.response?.data?.data?.error_code === 'reapply') {
      emit('reverify', message)
    } else if (Date.now() >= expiresAt) {
      emit('reverify', expiredMessage)
    } else {
      saveError.value = message
    }
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <el-form
    ref="resetForm"
    :model="form"
    :rules="rules"
    :disabled="saving"
    label-position="top"
    @submit.prevent="savePassword"
  >
    <el-form-item
      label="新密码"
      prop="password"
      inline-message
    >
      <el-input
        v-model="form.password"
        :type="showPassword ? 'text' : 'password'"
        placeholder="请输入新密码"
        autocomplete="new-password"
        aria-describedby="recovery-password-hint"
      >
        <template #suffix>
          <el-button
            link
            :aria-label="showPassword ? '隐藏新密码' : '显示新密码'"
            @click="showPassword = !showPassword"
          >
            {{ showPassword ? '隐藏' : '显示' }}
          </el-button>
        </template>
      </el-input>
      <PasswordHint id="recovery-password-hint" />
    </el-form-item>
    <el-form-item
      label="确认新密码"
      prop="confirmation"
      inline-message
    >
      <el-input
        v-model="form.confirmation"
        :type="showConfirmation ? 'text' : 'password'"
        placeholder="请再次输入新密码"
        autocomplete="new-password"
      >
        <template #suffix>
          <el-button
            link
            :aria-label="showConfirmation ? '隐藏确认密码' : '显示确认密码'"
            @click="showConfirmation = !showConfirmation"
          >
            {{ showConfirmation ? '隐藏' : '显示' }}
          </el-button>
        </template>
      </el-input>
    </el-form-item>
    <p
      v-if="saveError"
      class="save-error"
      role="alert"
    >
      {{ saveError }}
    </p>
    <div class="actions">
      <el-button @click="emit('reverify')">
        返回
      </el-button>
      <el-button
        type="primary"
        native-type="submit"
        :loading="saving"
      >
        确认修改
      </el-button>
    </div>
  </el-form>
</template>

<style scoped>
.actions {
  display: grid;
  grid-template-columns: 1fr 2fr;
  gap: 12px;
}

.actions :deep(.el-button + .el-button) {
  margin-left: 0;
}

.save-error {
  margin: 0 0 12px;
  color: var(--el-color-danger);
  overflow-wrap: anywhere;
}
</style>
