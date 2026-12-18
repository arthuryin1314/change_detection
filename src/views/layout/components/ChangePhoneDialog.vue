<script setup lang="ts">
import { onScopeDispose, reactive, shallowRef, useTemplateRef } from 'vue'
import { ElMessage } from 'element-plus'
import type { FormInstance, FormRules } from 'element-plus'
import { sendChangePhoneSms } from '@/api/auth/authentication'
import { changePhone } from '@/api/user/accounts'
import { usePhoneSms } from '@/composables/auth/usePhoneSms'
import { useUsersStore } from '@/stores/users'
import { oldPasswordRules } from '@/utils/auth/passwordRules'
import { phoneFormatRule } from '@/utils/auth/phoneRules'

const emit = defineEmits<{
  close: []
  changed: []
}>()
const usersStore = useUsersStore()
const sessionVersion = usersStore.sessionVersion
const form = reactive({ telNum: '', oldPassword: '' })
const formRef = useTemplateRef<FormInstance>('formRef')
const submitting = shallowRef(false)
const { code, receipt, sending, error, codeError, sendLabel, sendDisabled, send, validateCode, showError } =
  usePhoneSms(() => form.telNum, sendChangePhoneSms)
let active = true
onScopeDispose(() => { active = false })

const rules: FormRules<typeof form> = {
  telNum: [
    { required: true, message: '请输入新手机号', trigger: 'blur' },
    phoneFormatRule,
  ],
  oldPassword: oldPasswordRules,
}

async function sendCode() {
  const phone = form.telNum
  const valid = await formRef.value?.validateField('telNum', () => {})
  if (valid && active && usersStore.sessionVersion === sessionVersion && form.telNum === phone && !submitting.value) await send()
}

async function submit() {
  if (submitting.value || sending.value) return
  submitting.value = true
  try {
    const valid = await formRef.value?.validate(() => {})
    if (!valid || !active || usersStore.sessionVersion !== sessionVersion) return
    const proof = validateCode()
    if (!proof) return
    const { telNum, oldPassword } = form
    const user = await changePhone({ telNum, oldPassword, ...proof }).catch((cause: unknown) => {
      if (active && usersStore.sessionVersion === sessionVersion) showError(cause, 'submit', '更换手机号失败，请重试')
    })
    if (!user || !active || !usersStore.updateProfile(user, sessionVersion)) return
    emit('changed')
    ElMessage.success('登录手机号已更换')
  } finally {
    submitting.value = false
  }
}
</script>

<template>
  <el-dialog
    :model-value="true"
    title="更换登录手机号"
    width="min(460px, calc(100% - 32px))"
    append-to-body
    :show-close="!submitting"
    :close-on-click-modal="false"
    :close-on-press-escape="!submitting"
    @update:model-value="emit('close')"
  >
    <p class="change-phone-note">
      输入当前密码，使用新手机号接收验证码。
    </p>
    <el-form
      ref="formRef"
      :model="form"
      :rules="rules"
      :disabled="submitting"
      label-position="top"
      @submit.prevent="submit"
    >
      <el-form-item
        label="新手机号"
        prop="telNum"
      >
        <el-input
          v-model="form.telNum"
          type="tel"
          autocomplete="off"
        />
      </el-form-item>
      <el-form-item
        label="当前密码"
        prop="oldPassword"
      >
        <el-input
          v-model="form.oldPassword"
          type="password"
          autocomplete="current-password"
        />
      </el-form-item>
      <el-form-item label="短信验证码">
        <div class="change-phone-code">
          <el-input
            v-model="code"
            aria-label="短信验证码"
            :aria-invalid="Boolean(codeError)"
            aria-describedby="change-phone-sms-status change-phone-sms-error"
            inputmode="numeric"
            autocomplete="one-time-code"
            maxlength="6"
          />
          <el-button
            :disabled="submitting || sendDisabled"
            :loading="sending"
            @click="sendCode"
          >
            {{ sendLabel }}
          </el-button>
        </div>
      </el-form-item>
      <p
        v-if="receipt"
        id="change-phone-sms-status"
        class="change-phone-note"
        role="status"
      >
        验证码已发送至 {{ receipt.masked_phone }}，请留意【{{ receipt.sign }}】发送的短信。
      </p>
      <p
        v-if="codeError || error"
        id="change-phone-sms-error"
        class="change-phone-error"
        role="alert"
      >
        {{ codeError || error }}
      </p>
    </el-form>
    <template #footer>
      <el-button
        :disabled="submitting"
        @click="emit('close')"
      >
        取消
      </el-button>
      <el-button
        type="primary"
        :disabled="sending"
        :loading="submitting"
        @click="submit"
      >
        确认更换
      </el-button>
    </template>
  </el-dialog>
</template>

<style scoped>
.change-phone-note {
  margin: 0 0 12px;
  color: var(--el-text-color-regular);
}

.change-phone-code {
  display: grid;
  width: 100%;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 8px;
}

.change-phone-error {
  margin: 12px 0 0;
  color: var(--el-color-danger);
}
</style>
