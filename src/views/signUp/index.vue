<script setup lang="ts">
import { ref } from 'vue'
import { isAxiosError } from 'axios'
import { Avatar, Key, Back, Cellphone } from '@element-plus/icons-vue'
import { useRouter } from 'vue-router'
import { register } from '@/api/users'
import PasswordHint from '@/components/PasswordHint.vue'
import { useUsersStore } from '@/stores/users'
import { ElMessage } from 'element-plus'
import type { FormInstance, FormRules } from 'element-plus'
import type { RegisterPayload } from '@/types/user'
import { newPasswordRules } from '@/utils/passwordRules'

interface SignUpForm extends RegisterPayload {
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
const rules: FormRules<SignUpForm> = {
  name: [
    { required: true, message: '请输入用户名', trigger: 'blur' },
    { min: 2, max: 10, message: '用户名长度应在 2-10 字符之间', trigger: 'blur' }
  ],
  telNum: [
    { required: true, message: '请输入手机号', trigger: 'blur' },
    { pattern: /^1[3-9]\d{9}$/, message: '手机号格式不正确', trigger: 'blur' }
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
//注册按钮功能
async function btnOk() {
  await signForm.value?.validate(async (valid) => {
    if (!valid) return
    const { name, telNum, password, is_admin } = form.value
    const auth = await register({ name, telNum, password, is_admin }).catch((error: unknown) => {
      if (!isAxiosError(error)) throw error
    })
    if (!auth) return

    usersStore.token = auth.token
    usersStore.userInfo = auth.userInfo
    ElMessage.success('注册成功')
    await router.push('/')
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
            >
              <template #prefix>
                <el-icon>
                  <Cellphone />
                </el-icon>
              </template>
            </el-input>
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
                管理员
              </el-radio>
            </el-radio-group>
          </el-form-item>
          <div class="action-row single-action-row">
            <el-button
              type="primary"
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
  background: rgba(38, 72, 176, 0.92) url('@/assets/地球图.jpeg') no-repeat center / cover;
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
</style>
