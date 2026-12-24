<script setup lang="ts">
import { reactive, useTemplateRef } from 'vue'
import { isAxiosError } from 'axios'
import { ElMessage } from 'element-plus'
import type { FormInstance, FormRules } from 'element-plus'
import { updatePassword } from '@/api/auth/authentication'
import AccountFieldHint from '@/components/auth/AccountFieldHint.vue'
import PasswordHint from '@/components/auth/PasswordHint.vue'
import { useAccountFieldError } from '@/composables/auth/useAccountFieldError'
import { useAuthSubmit } from '@/composables/auth/useAuthSubmit'
import { useUsersStore } from '@/stores/users'
import type { UpdatePasswordPayload } from '@/types/auth/authentication'
import { newPasswordRules, oldPasswordRules } from '@/utils/auth/passwordRules'
import { redirectToLogin } from '@/utils/http/request'
import { getRequestError, isWriteOutcomeUnconfirmed } from '@/utils/http/apiError'

interface PasswordForm extends UpdatePasswordPayload {
  confirmPassword: string
}

const emit = defineEmits<{ close: [] }>()
const users = useUsersStore()
const form = reactive<PasswordForm>({ oldPassword: '', password: '', confirmPassword: '' })
const formRef = useTemplateRef<FormInstance>('formRef')
const { submitting, run } = useAuthSubmit(() => users.sessionVersion)
const { fieldError, showFieldError, clearFieldError } = useAccountFieldError(() => form, ['oldPassword', 'password'])
const rules: FormRules<PasswordForm> = {
  oldPassword: oldPasswordRules,
  password: [
    ...newPasswordRules,
    { validator: (_rule, value) => value !== form.oldPassword || new Error('新密码不能与旧密码相同'), trigger: 'blur' },
  ],
  confirmPassword: [
    { required: true, message: '请再次输入新密码', trigger: 'blur' },
    { validator: (_rule, value) => value === form.password || new Error('两次输入的密码不一致'), trigger: 'blur' },
  ],
}

async function submit() {
  await run(async isCurrent => {
    clearFieldError()
    const sessionVersion = users.sessionVersion
    const valid = await formRef.value?.validate(() => {})
    if (!valid || !isCurrent()) return
    const { oldPassword, password } = form
    try {
      await updatePassword({ oldPassword, password })
    } catch (cause) {
      if (!isAxiosError(cause)) throw cause
      if (!isCurrent()) return
      const failure = getRequestError(cause, '密码修改失败，请稍后再点“确认”。')
      if (failure.notified || failure.kind === 'cancelled' || showFieldError(failure.data?.field, failure.message)) return
      const reason = failure.kind === 'server' ? `${failure.message}。` : ''
      ElMessage.error(isWriteOutcomeUnconfirmed(failure)
        ? `${reason}暂时无法确认新密码是否已保存。请在账号菜单退出登录，再用新密码尝试登录。`
        : failure.message)
      return
    }
    if (!isCurrent()) return
    ElMessage.success('密码修改成功，请用新密码重新登录')
    emit('close')
    await redirectToLogin(sessionVersion)
  })
}
</script>

<template>
  <el-dialog
    :model-value="true"
    title="修改密码"
    width="min(520px, calc(100% - 32px))"
    class="profile-dialog"
    :show-close="!submitting"
    :close-on-click-modal="!submitting"
    :close-on-press-escape="!submitting"
    @update:model-value="emit('close')"
  >
    <p class="account-dialog-note">
      修改成功后将返回登录页，请使用新密码重新登录。
    </p>
    <el-form
      ref="formRef"
      :model="form"
      :rules="rules"
      :disabled="submitting"
      class="profile-form"
      label-position="right"
      label-width="120px"
      @submit.prevent="submit"
    >
      <el-form-item
        label="原密码"
        prop="oldPassword"
        :error="fieldError('oldPassword')"
        class="profile-form-item"
        inline-message
      >
        <el-input
          v-model="form.oldPassword"
          autocomplete="current-password"
          aria-describedby="change-password-original-hint"
          type="password"
          show-password
        />
        <PasswordHint
          id="change-password-original-hint"
          existing
        />
      </el-form-item>
      <el-form-item
        label="新密码"
        prop="password"
        :error="fieldError('password')"
        class="profile-form-item"
        inline-message
      >
        <el-input
          v-model="form.password"
          autocomplete="new-password"
          aria-describedby="change-password-hint change-password-difference-hint"
          type="password"
          show-password
        />
        <PasswordHint id="change-password-hint" />
        <AccountFieldHint id="change-password-difference-hint">
          须与原密码不同。
        </AccountFieldHint>
      </el-form-item>
      <el-form-item
        label="确认新密码"
        prop="confirmPassword"
        class="profile-form-item"
        inline-message
      >
        <el-input
          v-model="form.confirmPassword"
          autocomplete="new-password"
          aria-describedby="change-password-confirm-hint"
          type="password"
          show-password
        />
        <AccountFieldHint id="change-password-confirm-hint">
          须与新密码相同。
        </AccountFieldHint>
      </el-form-item>
    </el-form>
    <template #footer>
      <div class="dialog-footer">
        <el-button
          type="primary"
          :loading="submitting"
          @click="submit"
        >
          确认
        </el-button>
        <el-button
          :disabled="submitting"
          @click="emit('close')"
        >
          取消
        </el-button>
      </div>
    </template>
  </el-dialog>
</template>

<style scoped src="./accountDialog.css"></style>
