<script setup lang="ts">
import { onScopeDispose, reactive, shallowRef, useTemplateRef, watch } from 'vue'
import { useRouter } from 'vue-router'
import { CircleCheckFilled } from '@element-plus/icons-vue'
import type { FormInstance, FormRules } from 'element-plus'
import { sendPasswordResetSms, verifyPasswordResetSms } from '@/api/auth/authentication'
import { usePhoneSms } from '@/composables/auth/usePhoneSms'
import { phoneFormatRule } from '@/utils/auth/phoneRules'
import ResetPasswordForm from './components/ResetPasswordForm.vue'
import { takeRecoveryPhone } from '../../../utils/auth/phonePrefill'

const router = useRouter()
const phone = reactive({ telNum: takeRecoveryPhone() })
const verifyForm = useTemplateRef<FormInstance>('verifyForm')
const verifying = shallowRef(false)
const authorization = shallowRef<{ token: string; expiresAt: number }>()
const reverifyMessage = shallowRef('')
const complete = shallowRef(false)
const phoneRules: FormRules<typeof phone> = {
  telNum: [{ required: true, message: '请输入手机号', trigger: 'blur' }, phoneFormatRule],
}
const {
  code, receipt, sending, error: smsError, codeError, sendLabel, sendDisabled, send,
  validateCode, showError, clearReceipt,
} = usePhoneSms(() => phone.telNum, sendPasswordResetSms)
watch(() => phone.telNum, () => { reverifyMessage.value = '' })
let pageActive = true
onScopeDispose(() => { pageActive = false })

async function sendCode() {
  const telNum = phone.telNum
  if (await verifyForm.value?.validateField('telNum', () => {}) && pageActive && phone.telNum === telNum && !verifying.value) {
    reverifyMessage.value = ''
    await send()
  }
}

async function verifyCode() {
  if (verifying.value || sending.value) return
  verifying.value = true
  try {
    const valid = await verifyForm.value?.validate(() => {})
    if (!valid || !pageActive) return
    const proof = validateCode()
    if (!proof) return
    const result = await verifyPasswordResetSms(phone.telNum, proof).catch((cause: unknown) => {
      if (pageActive && receipt.value?.request_id === proof.request_id) {
        showError(cause, 'submit', '短信验证失败，请重试')
      }
    })
    if (!result || !pageActive || receipt.value?.request_id !== proof.request_id) return
    clearReceipt()
    authorization.value = { token: result.reset_token, expiresAt: Date.now() + result.expires_in * 1000 }
  } finally {
    verifying.value = false
  }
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
          @click="router.push('/login')"
        >
          返回登录
        </el-button>
      </div>
      <template v-else>
        <el-button
          v-if="!authorization"
          link
          type="primary"
          @click="router.push('/login')"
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
        :disabled="verifying"
        label-position="top"
        @submit.prevent="verifyCode"
      >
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
          inline-message
        >
          <el-input
            v-model="phone.telNum"
            placeholder="请输入手机号"
            type="tel"
            autocomplete="tel"
          />
        </el-form-item>
        <el-form-item label="短信验证码">
          <div class="sms-controls">
            <el-input
              v-model="code"
              aria-label="短信验证码"
              :aria-invalid="Boolean(codeError)"
              aria-describedby="recovery-sms-status recovery-sms-error"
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
          <p
            v-if="receipt"
            id="recovery-sms-status"
            class="sms-status"
            role="status"
          >
            若 {{ receipt.masked_phone }} 已绑定并验证，请留意【{{ receipt.sign }}】发送的短信。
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
