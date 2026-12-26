<script setup lang="ts">
import { ref } from 'vue'
import { isAxiosError } from 'axios'
import { Key, Cellphone } from '@element-plus/icons-vue'
import { login } from '@/api/auth/authentication'
import AccountFieldHint from '@/components/auth/AccountFieldHint.vue'
import { useAccountFieldError } from '@/composables/auth/useAccountFieldError'
import { useAuthPageNavigation, useAuthSubmit } from '@/composables/auth/useAuthSubmit'
import { useUsersStore } from '@/stores/users'
import { ElMessage } from 'element-plus'
import type { FormInstance, FormRules } from 'element-plus'
import type { LoginPayload } from '@/types/auth/authentication'
import { loginPasswordRules, newPasswordHint } from '@/utils/auth/passwordRules'
import { phoneFormatHint, phoneFormatRule } from '@/utils/auth/phoneRules'
import { prefillRecoveryPhone } from '@/utils/auth/phonePrefill'
import { getRequestError } from '@/utils/http/apiError'
import { invalidLoginResponseMessage } from '@/utils/auth/sessionResponse'

//登录必备参数
const loginForm = ref<FormInstance>()
const usersStore = useUsersStore()
const form = ref<LoginPayload>({
  telNum: '',
  password: '',
})
const rules: FormRules<LoginPayload> = {
  telNum: [
    { required: true, message: '请输入手机号', trigger: 'blur' },
    phoneFormatRule,
  ],
  password: loginPasswordRules,
}
const { submitting, run, invalidate } = useAuthSubmit(() => form.value.telNum, () => usersStore.sessionVersion)
const { fieldError, showFieldError, clearFieldError } = useAccountFieldError(() => form.value, ['telNum', 'password'])
const { leaving, leave, preloadHome } = useAuthPageNavigation(invalidate)

function forgotPassword() {
  if (leaving.value) return
  prefillRecoveryPhone(form.value.telNum)
  return leave({ name: 'ForgotPassword' })
}
//登录按钮功能
async function btnOk() {
  if (leaving.value) return
  await run(async isCurrent => {
    clearFieldError()
    const sessionVersion = usersStore.sessionVersion
    const valid = await loginForm.value?.validate(() => {})
    if (!valid || !isCurrent()) return
    const loginResponse = login(form.value).catch((error: unknown) => {
      if (!isAxiosError(error)) throw error
      if (isCurrent()) {
        const failure = getRequestError(error, '登录失败，请重新登录。')
        if (failure.notified || failure.kind === 'cancelled' || showFieldError(failure.data?.field, failure.message)) return
        if (failure.kind === 'network') {
          ElMessage.error('暂时无法登录，请检查网络后重新登录。')
        } else if (failure.kind === 'invalid-response' && error.response === undefined) {
          ElMessage.error(failure.message)
        } else if (failure.kind === 'gateway' || failure.kind === 'timeout' || failure.kind === 'invalid-response') {
          ElMessage.error(invalidLoginResponseMessage)
        } else {
          ElMessage.error(failure.message)
        }
      }
    })
    const homeReady = preloadHome()
    const auth = await loginResponse
    if (!auth || !isCurrent()) return
    await homeReady
    if (!isCurrent() || !usersStore.startSession(auth, sessionVersion)) return

    ElMessage.success('登录成功')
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
        <h2 class="form-title">
          遥感影像变化检测系统
        </h2>
        <el-form
          ref="loginForm"
          class="login-form"
          :model="form"
          :rules="rules"
          label-position="top"
          @submit.prevent="btnOk"
        >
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
              autocomplete="username"
              aria-describedby="login-phone-hint"
            >
              <template #prefix>
                <el-icon>
                  <Cellphone />
                </el-icon>
              </template>
            </el-input>
            <AccountFieldHint id="login-phone-hint">
              {{ phoneFormatHint }}
            </AccountFieldHint>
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
              type="password"
              autocomplete="current-password"
              aria-describedby="login-password-hint"
              :disabled="submitting || leaving"
              show-password
            >
              <template #prefix>
                <el-icon>
                  <Key />
                </el-icon>
              </template>
            </el-input>
            <AccountFieldHint id="login-password-hint">
              {{ newPasswordHint }}
            </AccountFieldHint>
          </el-form-item>
          <el-button
            class="forgot-password"
            type="primary"
            link
            @click="forgotPassword"
          >
            忘记密码？
          </el-button>
          <div class="action-row">
            <el-button
              type="primary"
              class="action-btn"
              :loading="submitting"
              :disabled="leaving"
              native-type="submit"
            >
              登录
            </el-button>
            <el-button
              class="action-btn"
              @click="leave('/signup')"
            >
              注册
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
  min-height: 300px;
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

.forgot-password {
  align-self: flex-end;
}

.action-row {
  margin-top: auto;
  display: flex;
  gap: 12px;
}

.action-btn {
  flex: 1;
  height: 44px;
  font-size: 16px;
  font-weight: 600;
}

@media (max-width: 992px) {
  .logo-panel {
    display: none;
  }

  .login-form-wrap {
    flex: 1;
  }
}
</style>
