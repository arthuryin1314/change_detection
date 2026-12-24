<script setup lang="ts">
import { onScopeDispose, reactive, shallowRef, useTemplateRef } from 'vue'
import { isAxiosError } from 'axios'
import type { FormInstance, FormRules } from 'element-plus'
import { resetPassword } from '@/api/auth/authentication'
import PasswordHint from '@/components/auth/PasswordHint.vue'
import { useAuthSubmit } from '@/composables/auth/useAuthSubmit'
import { getRequestError, isWriteOutcomeUnconfirmed } from '@/utils/http/apiError'
import { newPasswordRules } from '@/utils/auth/passwordRules'

const { telNum, token, expiresAt, leaving } = defineProps<{ telNum: string; token: string; expiresAt: number; leaving: boolean }>()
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
const { submitting: saving, run } = useAuthSubmit(() => leaving)
const saveError = shallowRef('')
const expiredMessage = '验证码已过期，请重新获取验证码。'

const expiration = setTimeout(() => {
  if (!saving.value) emit('reverify', expiredMessage)
}, Math.max(0, expiresAt - Date.now()))
onScopeDispose(() => {
  clearTimeout(expiration)
  form.password = ''
  form.confirmation = ''
})

async function savePassword() {
  if (leaving) return
  await run(async isCurrent => {
    saveError.value = ''
    const valid = await resetForm.value?.validate(() => {})
    if (!isCurrent()) return
    if (Date.now() >= expiresAt) {
      emit('reverify', expiredMessage)
      return
    }
    if (!valid) return

    try {
      await resetPassword({ telNum, reset_token: token, password: form.password })
    } catch (cause) {
      if (!isAxiosError(cause)) throw cause
      if (!isCurrent()) return
      const failure = getRequestError(cause, '密码修改失败，请再点“确认修改”。')
      if (failure.notified || failure.kind === 'cancelled') return
      if (failure.data?.error_code === 'reapply') {
        emit('reverify', failure.message)
      } else if (Date.now() >= expiresAt) {
        emit('reverify', expiredMessage)
      } else if (isWriteOutcomeUnconfirmed(failure)) {
        const reason = failure.kind === 'server' ? `${failure.message}。` : ''
        saveError.value = failure.publicReason ?? `${reason}暂时无法确认新密码是否已保存。请先返回登录页，用新密码尝试登录。`
      } else {
        saveError.value = failure.message
      }
      return
    }
    if (!isCurrent()) return
    form.password = ''
    form.confirmation = ''
    emit('saved')
  })
}
</script>

<template>
  <el-form
    ref="resetForm"
    :model="form"
    :rules="rules"
    :disabled="saving || leaving"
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
        type="password"
        show-password
        placeholder="请输入新密码"
        autocomplete="new-password"
        aria-describedby="recovery-password-hint"
      />
      <PasswordHint id="recovery-password-hint" />
    </el-form-item>
    <el-form-item
      label="确认新密码"
      prop="confirmation"
      inline-message
    >
      <el-input
        v-model="form.confirmation"
        type="password"
        show-password
        placeholder="请再次输入新密码"
        autocomplete="new-password"
      />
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
