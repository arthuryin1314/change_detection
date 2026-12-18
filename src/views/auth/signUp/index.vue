<script setup lang="ts">
import { onScopeDispose, ref, shallowRef } from 'vue'
import { Avatar, Key, Back, Cellphone } from '@element-plus/icons-vue'
import { onBeforeRouteLeave, useRouter } from 'vue-router'
import { register, sendRegistrationSms } from '@/api/auth/authentication'
import PasswordHint from '@/components/auth/PasswordHint.vue'
import { useUsersStore } from '@/stores/users'
import { ElMessage, ElMessageBox } from 'element-plus'
import type { FormInstance, FormRules } from 'element-plus'
import type { RegisterPayload } from '@/types/auth/authentication'
import { newPasswordRules } from '@/utils/auth/passwordRules'
import { phoneFormatRule } from '@/utils/auth/phoneRules'
import { usePhoneSms } from '@/composables/auth/usePhoneSms'

interface SignUpForm extends Omit<RegisterPayload, 'request_id' | 'code'> {
  confirmPassword: string
}

const usersStore = useUsersStore()
//注册必备数据
const form = ref<SignUpForm>({
  name: '',
  telNum: '',
  password: '',
  is_admin: false,
  confirmPassword: ''
})
const signForm = ref<FormInstance>()
const submitting = shallowRef(false)
const { code, receipt, sending, error: smsError, codeError, sendLabel, sendDisabled, send, validateCode, showError } =
  usePhoneSms(() => form.value.telNum, sendRegistrationSms)
let pageActive = true
let registrationAttempt = 0
onScopeDispose(() => { pageActive = false })
onBeforeRouteLeave(() => { registrationAttempt++ })
const rules: FormRules<SignUpForm> = {
  name: [
    { required: true, message: '请输入用户名', trigger: 'blur' },
    { min: 2, max: 10, message: '用户名长度应在 2-10 字符之间', trigger: 'blur' }
  ],
  telNum: [
    { required: true, message: '请输入手机号', trigger: 'blur' },
    phoneFormatRule,
  ],
  password: newPasswordRules,
  confirmPassword: [
    { required: true, message: '请再次输入密码', trigger: 'blur' },
    { validator: (rule, value, callback) => {
      if (value !== form.value.password) {
        callback(new Error('两次输入的密码不一致'))
      } else {
        callback()
      }
    }, trigger: 'blur' }
  ]
}
//返回按钮功能
const router = useRouter()
function backToLogin() {
  signForm.value?.resetFields()
  router.push('/login')
}
async function sendCode() {
  const phone = form.value.telNum
  if (await signForm.value?.validateField('telNum', () => {}) && pageActive && form.value.telNum === phone && !submitting.value) {
    await send()
  }
}
//注册按钮功能
async function btnOk() {
  if (submitting.value || sending.value) return
  const attempt = ++registrationAttempt
  const sessionVersion = usersStore.sessionVersion
  const isCurrentAttempt = () => pageActive && registrationAttempt === attempt && usersStore.sessionVersion === sessionVersion
  submitting.value = true
  try {
    const valid = await signForm.value?.validate(() => {})
    if (!isCurrentAttempt()) return
    const proof = validateCode()
    if (!valid || !proof) return
    const { name, telNum, password, is_admin } = form.value
    if (is_admin) {
      try {
        await ElMessageBox.confirm('您即将注册成管理员，是否确认？', '提示', {
          confirmButtonText: '确认',
          cancelButtonText: '取消',
        })
      } catch (action) {
        if (action !== 'cancel' && action !== 'close') throw action
        form.value.is_admin = false
        return
      }
      if (!isCurrentAttempt()) return
    }
    const auth = await register({ name, telNum, password, is_admin, ...proof }).catch((cause: unknown) => {
      if (isCurrentAttempt()) showError(cause, 'submit', '注册失败，请重试')
    })
    if (!auth || !isCurrentAttempt() || !usersStore.startSession(auth, sessionVersion)) return
    ElMessage.success('注册成功')
    await router.push('/')
  } finally {
    submitting.value = false
  }
}
</script>

<template>
  <div class="login-container">
    <div class="logo-panel" />

    <div class="login-form-wrap">
      <el-card
        class="login-card"
        shadow="always"
      >
        <el-button
          :icon="Back"
          :disabled="submitting"
          class="back-btn"
          @click="backToLogin"
        >
          返回
        </el-button>
        <h2 class="form-title">
          用户注册
        </h2>
        <el-form
          ref="signForm"
          class="login-form"
          :model="form"
          :rules="rules"
          :disabled="submitting"
        >
          <el-form-item
            class="form-item-wrap"
            prop="name"
          >
            <el-input
              v-model="form.name"
              class="form-item"
              placeholder="请输入用户名"
            >
              <template #prefix>
                <el-icon>
                  <Avatar />
                </el-icon>
              </template>
            </el-input>
          </el-form-item>
          <el-form-item
            class="form-item-wrap"
            prop="telNum"
          >
            <el-input
              v-model="form.telNum"
              class="form-item"
              placeholder="请输入手机号"
              type="tel"
            >
              <template #prefix>
                <el-icon>
                  <Cellphone />
                </el-icon>
              </template>
            </el-input>
          </el-form-item>
          <el-form-item class="form-item-wrap">
            <div class="sms-controls">
              <el-input
                v-model="code"
                class="sms-code-input"
                aria-label="短信验证码"
                :aria-invalid="Boolean(codeError)"
                aria-describedby="signup-sms-status signup-sms-error"
                placeholder="请输入验证码"
                inputmode="numeric"
                autocomplete="one-time-code"
                maxlength="6"
              />
              <el-button
                :loading="sending"
                :disabled="submitting || sendDisabled"
                @click="sendCode"
              >
                {{ sendLabel }}
              </el-button>
            </div>
            <p
              v-if="receipt"
              id="signup-sms-status"
              class="sms-status"
              role="status"
            >
              验证码已发送至 {{ receipt.masked_phone }}，请留意【{{ receipt.sign }}】发送的短信。
            </p>
            <p
              v-if="smsError || codeError"
              id="signup-sms-error"
              class="sms-error"
              role="alert"
            >
              {{ codeError || smsError }}
            </p>
          </el-form-item>
          <el-form-item
            class="form-item-wrap"
            prop="password"
            inline-message
          >
            <el-input
              v-model="form.password"
              class="form-item"
              placeholder="请输入密码"
              aria-describedby="signup-password-hint"
              type="password"
              show-password
            >
              <template #prefix>
                <el-icon>
                  <Key />
                </el-icon>
              </template>
            </el-input>
            <PasswordHint id="signup-password-hint" />
          </el-form-item>
          <el-form-item
            class="form-item-wrap"
            prop="confirmPassword"
          >
            <el-input
              v-model="form.confirmPassword"
              class="form-item"
              placeholder="请再次输入密码"
              type="password"
              show-password
            >
              <template #prefix>
                <el-icon>
                  <Key />
                </el-icon>
              </template>
            </el-input>
          </el-form-item>
          <el-form-item
            label="注册身份"
            prop="is_admin"
          >
            <el-radio-group v-model="form.is_admin">
              <el-radio :value="false">
                普通用户
              </el-radio>
              <el-radio :value="true">
                成为管理员
              </el-radio>
            </el-radio-group>
          </el-form-item>
          <div class="action-row single-action-row">
            <el-button
              type="primary"
              :loading="submitting"
              :disabled="sending"
              class="action-btn"
              @click="btnOk()"
            >
              注册完成
            </el-button>
          </div>
        </el-form>
      </el-card>
    </div>
  </div>
</template>

<style scoped>
.login-container {
  display: flex;
  min-height: 100vh;
  background: #f5f7fb;
}

.logo-panel {
  flex: 3;
  background: rgba(38, 72, 176, 0.92) url('@/assets/images/地球图.jpeg') no-repeat center / cover;
  border-top-right-radius: 60px;
  border-bottom-right-radius: 60px;
}

.login-form-wrap {
  flex: 2;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
}

.login-card {
  width: 100%;
  max-width: 560px;
  min-height: 320px;
  border-radius: 14px;
}

.login-card :deep(.el-card__body) {
  height: 100%;
  box-sizing: border-box;
  padding: 34px 28px 28px;
  display: flex;
  flex-direction: column;
}

.form-title {
  margin: 0 0 24px;
  font-size: 24px;
  font-weight: 600;
  color: #1f2d3d;
  text-align: center;
}

.login-form {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 18px;
}

.login-form :deep(.el-form-item) {
  margin-bottom: 0;
}

.form-item {
  width: 100%;
}

.form-item :deep(.el-input__wrapper) {
  min-height: 40px;
}

.sms-controls {
  display: flex;
  flex: 1 1 100%;
  gap: 8px;
}

.sms-code-input {
  min-width: 0;
}

.sms-controls :deep(.el-button) {
  height: 40px;
}

.sms-status,
.sms-error {
  margin: 4px 0 0;
  line-height: 1.5;
  font-size: 13px;
  overflow-wrap: anywhere;
}

.sms-status {
  color: #43536a;
}

.sms-error {
  color: #ad2626;
}

.action-row {
  margin-top: auto;
  display: flex;
  gap: 12px;
}

.single-action-row .action-btn {
  width: 100%;
}

.action-btn {
  flex: 1;
  height: 44px;
  font-size: 16px;
  font-weight: 600;
}

.back-btn {
  width: 84px;
}

@media (max-width: 992px) {
  .logo-panel {
    display: none;
  }

  .login-form-wrap {
    flex: 1;
  }
}

@media (max-width: 420px) {
  .login-form-wrap {
    padding-inline: 16px;
  }

  .login-card :deep(.el-card__body) {
    padding-inline: 20px;
  }

  .sms-controls :deep(.el-button) {
    padding-inline: 10px;
  }
}
</style>
