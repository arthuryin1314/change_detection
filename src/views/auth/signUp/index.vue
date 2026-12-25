<script setup lang="ts">
import { ref } from 'vue'
import { Avatar, Key, Back, Cellphone } from '@element-plus/icons-vue'
import { register, sendRegistrationSms } from '@/api/auth/authentication'
import AccountFieldHint from '@/components/auth/AccountFieldHint.vue'
import PasswordHint from '@/components/auth/PasswordHint.vue'
import { useUsersStore } from '@/stores/users'
import { ElMessage, ElMessageBox } from 'element-plus'
import type { FormInstance, FormRules } from 'element-plus'
import type { RegisterPayload } from '@/types/auth/authentication'
import { newPasswordRules } from '@/utils/auth/passwordRules'
import { phoneFormatHint, phoneFormatRule, smsCodeHint } from '@/utils/auth/phoneRules'
import { normalizeUsername, usernameHint, usernameRules } from '@/utils/auth/usernameRules'
import { usePhoneSms } from '@/composables/auth/usePhoneSms'
import { useAccountFieldError } from '@/composables/auth/useAccountFieldError'
import { useAuthPageNavigation, useAuthSubmit } from '@/composables/auth/useAuthSubmit'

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
const phone = () => form.value.telNum
const session = () => usersStore.sessionVersion
const { submitting, run, invalidate } = useAuthSubmit(phone, session)
const { fieldError, showFieldError, clearFieldError } = useAccountFieldError(() => form.value, ['name', 'telNum', 'password'])
const { code, receipt, sending, error: smsError, codeError, sendLabel, sendDisabled, send, validateCode, showError, cancelSend } =
  usePhoneSms(phone, sendRegistrationSms, session, showFieldError)
const { leaving, leave } = useAuthPageNavigation(() => {
  invalidate()
  cancelSend()
})
const rules: FormRules<SignUpForm> = {
  name: usernameRules,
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
async function sendCode() {
  if (submitting.value || leaving.value || sendDisabled.value) return
  clearFieldError()
  await send(() => signForm.value?.validateField('telNum', () => {}))
}
//注册按钮功能
async function btnOk() {
  if (sending.value || leaving.value) return
  await run(async isCurrent => {
    clearFieldError()
    const sessionVersion = usersStore.sessionVersion
    const valid = await signForm.value?.validate(() => {})
    if (!isCurrent()) return
    const proof = validateCode()
    if (!valid || !proof) return
    const { name, telNum, password, is_admin } = form.value
    if (is_admin) {
      try {
        await ElMessageBox.confirm('确定注册为管理员吗？你将能管理模型，并能将普通用户升级为管理员。', '提示', {
          confirmButtonText: '确认',
          cancelButtonText: '取消',
        })
      } catch (action) {
        if (action !== 'cancel' && action !== 'close') throw action
        if (isCurrent()) form.value.is_admin = false
        return
      }
      if (!isCurrent()) return
    }
    const auth = await register({ name: normalizeUsername(name), telNum, password, is_admin, ...proof }).catch((cause: unknown) => {
      if (isCurrent()) {
        showError(cause, 'submit', '注册失败，请再点“注册完成”提交', '暂时无法确认账号是否已注册。请先用填写的手机号和密码登录。')
      }
    })
    if (!auth || !isCurrent() || !usersStore.startSession(auth, sessionVersion)) return
    ElMessage.success('注册成功')
    await leave('/')
  })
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
          :disabled="submitting || leaving"
          class="back-btn"
          @click="leave('/login')"
        >
          返回登录
        </el-button>
        <h2 class="form-title">
          用户注册
        </h2>
        <el-form
          ref="signForm"
          class="login-form"
          :model="form"
          :rules="rules"
          :disabled="submitting || leaving"
          label-position="top"
          @submit.prevent="btnOk"
        >
          <el-form-item
            class="form-item-wrap"
            label="用户名"
            prop="name"
            :error="fieldError('name')"
            inline-message
          >
            <el-input
              v-model="form.name"
              class="form-item"
              placeholder="请输入用户名"
              aria-describedby="signup-name-hint"
            >
              <template #prefix>
                <el-icon>
                  <Avatar />
                </el-icon>
              </template>
            </el-input>
            <AccountFieldHint id="signup-name-hint">
              {{ usernameHint }}
            </AccountFieldHint>
          </el-form-item>
          <el-form-item
            class="form-item-wrap"
            label="登录手机号"
            prop="telNum"
            :error="fieldError('telNum')"
            inline-message
          >
            <el-input
              v-model="form.telNum"
              class="form-item"
              placeholder="请输入手机号"
              type="tel"
              autocomplete="tel"
              aria-describedby="signup-phone-hint"
            >
              <template #prefix>
                <el-icon>
                  <Cellphone />
                </el-icon>
              </template>
            </el-input>
            <AccountFieldHint id="signup-phone-hint">
              {{ phoneFormatHint }}
            </AccountFieldHint>
          </el-form-item>
          <el-form-item
            class="form-item-wrap"
            label="短信验证码"
            required
          >
            <div class="sms-controls">
              <el-input
                v-model="code"
                class="sms-code-input"
                aria-label="短信验证码"
                :aria-invalid="Boolean(codeError)"
                aria-describedby="signup-code-hint signup-sms-status signup-sms-error"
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
            <AccountFieldHint id="signup-code-hint">
              {{ smsCodeHint }}
            </AccountFieldHint>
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
            label="密码"
            prop="password"
            :error="fieldError('password')"
            inline-message
          >
            <el-input
              v-model="form.password"
              class="form-item"
              placeholder="请输入密码"
              aria-describedby="signup-password-hint"
              type="password"
              autocomplete="new-password"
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
            label="确认密码"
            prop="confirmPassword"
            inline-message
          >
            <el-input
              v-model="form.confirmPassword"
              class="form-item"
              placeholder="请再次输入密码"
              type="password"
              autocomplete="new-password"
              aria-describedby="signup-confirm-password-hint"
              show-password
            >
              <template #prefix>
                <el-icon>
                  <Key />
                </el-icon>
              </template>
            </el-input>
            <AccountFieldHint id="signup-confirm-password-hint">
              须与填写的密码相同。
            </AccountFieldHint>
          </el-form-item>
          <el-form-item
            label="注册身份（默认普通用户）"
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
          <AccountFieldHint id="signup-result-hint">
            <template v-if="form.is_admin">
              管理员在普通用户拥有的权限的基础上，可管理模型，并为其他用户开通管理员权限。
            </template>
            <template v-else>
              普通用户可以管理并对比影像，并使用管理员设置的模型进行地物识别或变化检测
            </template>
          </AccountFieldHint>
          <div class="action-row single-action-row">
            <el-button
              type="primary"
              :loading="submitting"
              :disabled="sending"
              class="action-btn"
              aria-describedby="signup-result-hint"
              native-type="submit"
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
  align-self: flex-start;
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
