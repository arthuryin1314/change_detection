<script setup lang="ts">
import { reactive, useTemplateRef } from 'vue'
import { ElMessage } from 'element-plus'
import type { FormInstance, FormRules } from 'element-plus'
import { sendChangePhoneSms } from '@/api/auth/authentication'
import { changePhone } from '@/api/user/accounts'
import AccountFieldHint from '@/components/auth/AccountFieldHint.vue'
import PasswordHint from '@/components/auth/PasswordHint.vue'
import { useAccountFieldError } from '@/composables/auth/useAccountFieldError'
import { usePhoneSms } from '@/composables/auth/usePhoneSms'
import { useAuthSubmit } from '@/composables/auth/useAuthSubmit'
import { useUsersStore } from '@/stores/users'
import { oldPasswordRules } from '@/utils/auth/passwordRules'
import { phoneFormatHint, phoneFormatRule, smsCodeHint } from '@/utils/auth/phoneRules'

const emit = defineEmits<{
  close: []
  changed: []
}>()
const usersStore = useUsersStore()
const form = reactive({ telNum: '', oldPassword: '' })
const formRef = useTemplateRef<FormInstance>('formRef')
const phone = () => form.telNum
const session = () => usersStore.sessionVersion
const { submitting, run } = useAuthSubmit(phone, session)
const { fieldError, showFieldError, clearFieldError } = useAccountFieldError(() => form, ['telNum', 'oldPassword'])
const { code, receipt, sending, error, codeError, sendLabel, sendDisabled, send, validateCode, showError } =
  usePhoneSms(phone, sendChangePhoneSms, session, showFieldError)

const rules: FormRules<typeof form> = {
  telNum: [
    { required: true, message: '请输入新手机号', trigger: 'blur' },
    phoneFormatRule,
    { validator: (_rule, value) => value !== usersStore.userInfo?.telNum || new Error('请输入与当前手机号不同的新手机号'), trigger: 'blur' },
  ],
  oldPassword: oldPasswordRules,
}

async function sendCode() {
  if (submitting.value || sendDisabled.value) return
  clearFieldError()
  await send(() => formRef.value?.validateField('telNum', () => {}))
}

async function submit() {
  if (sending.value) return
  await run(async isCurrent => {
    clearFieldError()
    const sessionVersion = usersStore.sessionVersion
    const valid = await formRef.value?.validate(() => {})
    if (!valid || !isCurrent()) return
    const proof = validateCode()
    if (!proof) return
    const { telNum, oldPassword } = form
    const user = await changePhone({ telNum, oldPassword, ...proof }).catch((cause: unknown) => {
      if (isCurrent()) {
        showError(cause, 'submit', '更换手机号失败，请再点“确认更换”', '暂时无法确认手机号是否已更换。请刷新页面后，在“修改用户资料”核对登录手机号。')
      }
    })
    if (!user || !isCurrent() || !usersStore.updateProfile(user, sessionVersion)) return
    emit('changed')
    ElMessage.success('登录手机号已更换')
  })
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
      输入当前密码和新手机号收到的验证码。更换后请用新手机号登录，本次仍可继续使用，关闭后返回个人资料。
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
        :error="fieldError('telNum')"
        inline-message
      >
        <el-input
          v-model="form.telNum"
          type="tel"
          autocomplete="off"
          aria-describedby="change-phone-number-hint"
        />
        <AccountFieldHint id="change-phone-number-hint">
          {{ phoneFormatHint }}须与当前手机号不同。
        </AccountFieldHint>
      </el-form-item>
      <el-form-item
        label="当前密码"
        prop="oldPassword"
        :error="fieldError('oldPassword')"
        inline-message
      >
        <el-input
          v-model="form.oldPassword"
          type="password"
          autocomplete="current-password"
          aria-describedby="change-phone-password-hint"
        />
        <PasswordHint
          id="change-phone-password-hint"
          existing
        />
      </el-form-item>
      <el-form-item
        label="短信验证码"
        required
      >
        <div class="change-phone-code">
          <el-input
            v-model="code"
            aria-label="短信验证码"
            :aria-invalid="Boolean(codeError)"
            aria-describedby="change-phone-code-hint change-phone-sms-status change-phone-sms-error"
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
        <AccountFieldHint id="change-phone-code-hint">
          {{ smsCodeHint }}
        </AccountFieldHint>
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
