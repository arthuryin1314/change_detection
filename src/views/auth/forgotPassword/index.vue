<script setup lang="ts">
import { reactive, shallowRef, useTemplateRef, watch } from 'vue'
import { CircleCheckFilled } from '@element-plus/icons-vue'
import type { FormInstance, FormRules } from 'element-plus'
import { sendPasswordResetSms, verifyPasswordResetSms } from '@/api/auth/authentication'
import AccountFieldHint from '@/components/auth/AccountFieldHint.vue'
import { useAccountFieldError } from '@/composables/auth/useAccountFieldError'
import { usePhoneSms } from '@/composables/auth/usePhoneSms'
import { useAuthPageNavigation, useAuthSubmit } from '@/composables/auth/useAuthSubmit'
import { useUsersStore } from '@/stores/users'
import { phoneFormatHint, phoneFormatRule, smsCodeHint } from '@/utils/auth/phoneRules'
import ResetPasswordForm from './components/ResetPasswordForm.vue'
import { takeRecoveryPhone } from '@/utils/auth/phonePrefill'

const phone = reactive({ telNum: takeRecoveryPhone() })
const users = useUsersStore()
const session = () => users.sessionVersion
const verifyForm = useTemplateRef<FormInstance>('verifyForm')
const { submitting: verifying, run, invalidate } = useAuthSubmit(() => phone.telNum, session)
const { fieldError, showFieldError, clearFieldError } = useAccountFieldError(() => phone, ['telNum'])
const authorization = shallowRef<{ token: string; expiresAt: number }>()
const reverifyMessage = shallowRef('')
const complete = shallowRef(false)
const phoneRules: FormRules<typeof phone> = {
  telNum: [{ required: true, message: '请输入手机号', trigger: 'blur' }, phoneFormatRule],
}
const {
  code, receipt, sending, error: smsError, codeError, sendLabel, sendDisabled, send,
  validateCode, showError, clearReceipt, cancelSend,
} = usePhoneSms(() => phone.telNum, sendPasswordResetSms, session, showFieldError)
watch(() => phone.telNum, () => { reverifyMessage.value = '' })
watch(session, () => {
  phone.telNum = ''
  authorization.value = undefined
  reverifyMessage.value = ''
  complete.value = false
}, { flush: 'sync' })
const { leaving, leave } = useAuthPageNavigation(() => {
  invalidate()
  cancelSend()
})

async function sendCode() {
  if (verifying.value || leaving.value || sendDisabled.value) return
  clearFieldError()
  reverifyMessage.value = ''
  await send(() => verifyForm.value?.validateField('telNum', () => {}))
}

async function verifyCode() {
  if (sending.value || leaving.value) return
  await run(async isCurrent => {
    clearFieldError()
    const valid = await verifyForm.value?.validate(() => {})
    if (!valid || !isCurrent()) return
    const proof = validateCode()
    if (!proof) return
    const result = await verifyPasswordResetSms(phone.telNum, proof).catch((cause: unknown) => {
      if (isCurrent()) {
        showError(cause, 'submit', '短信验证失败，请核对验证码后再点“下一步”', '暂时无法确认手机验证是否通过，请稍后再点“下一步”验证。')
      }
    })
    if (!result || !isCurrent()) return
    clearReceipt()
    authorization.value = { token: result.reset_token, expiresAt: Date.now() + result.expires_in * 1000 }
  })
}

function reverify(message = '') {
  authorization.value = undefined
  reverifyMessage.value = message
}

function showSuccess() {
  authorization.value = undefined
  complete.value = true
}
</script>

<template>
  <main class="recovery-page">
    <el-card
      class="recovery-card"
      shadow="always"
    >
      <div
        v-if="complete"
        class="success"
        role="status"
      >
        <CircleCheckFilled
          class="success-icon"
          aria-hidden="true"
        />
        <h1 class="title">
          密码修改成功
        </h1>
        <p>请使用新密码重新登录</p>
        <el-button
          class="step-action"
          type="primary"
          @click="leave('/login')"
        >
          返回登录
        </el-button>
      </div>
      <template v-else>
        <el-button
          v-if="!authorization"
          link
          type="primary"
          @click="leave('/login')"
        >
          返回登录
        </el-button>
        <h1 class="title">
          找回密码
        </h1>
        <ol
          class="progress"
          aria-label="找回密码进度"
        >
          <li :aria-current="authorization ? undefined : 'step'">
            验证身份
          </li>
          <li :aria-current="authorization ? 'step' : undefined">
            修改密码
          </li>
        </ol>
      </template>
      <el-form
        v-if="!complete && !authorization"
        ref="verifyForm"
        :model="phone"
        :rules="phoneRules"
        :disabled="verifying || leaving"
        label-position="top"
        @submit.prevent="verifyCode"
      >
        <p class="recovery-note">
          使用账号已绑定并验证的手机号接收验证码，再设置新密码。
        </p>
        <p
          v-if="reverifyMessage"
          class="reverify-message"
          role="alert"
        >
          {{ reverifyMessage }}
        </p>
        <el-form-item
          label="手机号"
          prop="telNum"
          :error="fieldError('telNum')"
          inline-message
        >
          <el-input
            v-model="phone.telNum"
            placeholder="请输入手机号"
            type="tel"
            autocomplete="tel"
            aria-describedby="recovery-phone-hint"
          />
          <AccountFieldHint id="recovery-phone-hint">
            {{ phoneFormatHint }}
          </AccountFieldHint>
        </el-form-item>
        <el-form-item
          label="短信验证码"
          required
        >
          <div class="sms-controls">
            <el-input
              v-model="code"
              aria-label="短信验证码"
              :aria-invalid="Boolean(codeError)"
              aria-describedby="recovery-code-hint recovery-sms-status recovery-sms-error"
              placeholder="请输入验证码"
              inputmode="numeric"
              autocomplete="one-time-code"
              maxlength="6"
            />
            <el-button
              :loading="sending"
              :disabled="sendDisabled"
              @click="sendCode"
            >
              {{ sendLabel }}
            </el-button>
          </div>
          <AccountFieldHint id="recovery-code-hint">
            {{ smsCodeHint }}
          </AccountFieldHint>
          <p
            v-if="receipt"
            id="recovery-sms-status"
            class="sms-status"
            role="status"
          >
            如果该手机号已绑定并验证，验证码已发送至 {{ receipt.masked_phone }}，请留意【{{ receipt.sign }}】发来的短信。
          </p>
          <p
            v-if="smsError || codeError"
            id="recovery-sms-error"
            class="sms-error"
            role="alert"
          >
            {{ codeError || smsError }}
          </p>
        </el-form-item>
        <el-button
          class="step-action"
          type="primary"
          native-type="submit"
          :loading="verifying"
          :disabled="sending"
        >
          下一步
        </el-button>
      </el-form>
      <ResetPasswordForm
        v-else-if="authorization"
        :tel-num="phone.telNum"
        :token="authorization.token"
        :expires-at="authorization.expiresAt"
        :leaving="leaving"
        @reverify="reverify"
        @saved="showSuccess"
      />
    </el-card>
  </main>
</template>

<style scoped>
.recovery-page {
  position: absolute;
  inset: 0 0 auto;
  display: grid;
  min-height: 100vh;
  min-height: 100dvh;
  box-sizing: border-box;
  place-items: center;
  padding: 24px 16px;
  background: #f5f7fb;
}

.recovery-card {
  box-sizing: border-box;
  width: min(100%, 480px);
  border-radius: 14px;
}

.recovery-card :deep(.el-card__body) {
  padding: clamp(20px, 5vw, 32px);
}

.title {
  margin: 18px 0 22px;
  font-size: 24px;
  text-align: center;
}

.progress {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
  margin: 0 0 24px;
  padding: 0;
  color: var(--el-text-color-regular);
  list-style: none;
  text-align: center;
}

.progress > li {
  padding: 8px 0;
  border-bottom: 2px solid var(--el-border-color);
}

.progress > [aria-current='step'] {
  border-bottom-color: var(--el-color-primary);
  color: var(--el-color-primary-dark-2);
  font-weight: 600;
}

.sms-controls {
  display: grid;
  width: 100%;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 8px;
}

.sms-status,
.sms-error {
  width: 100%;
  margin: 8px 0 0;
  line-height: 1.5;
  overflow-wrap: anywhere;
}

.recovery-note {
  margin: 0 0 14px;
  color: var(--el-text-color-regular);
  line-height: 1.5;
}

.sms-status {
  color: var(--el-text-color-regular);
}

.sms-error {
  color: var(--el-color-danger);
}

.reverify-message {
  margin: 0 0 14px;
  color: var(--el-color-danger);
  overflow-wrap: anywhere;
}

.success {
  padding: 12px 0 0;
  text-align: center;
}

.success .title {
  margin-bottom: 12px;
}

.success p {
  margin: 0 0 22px;
  color: var(--el-text-color-regular);
}

.success-icon {
  width: 52px;
  height: 52px;
  color: var(--el-color-success);
}

.step-action {
  width: 100%;
}

@media (max-width: 350px) {
  .sms-controls {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
