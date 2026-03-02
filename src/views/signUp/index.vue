<script setup>
import { ref } from 'vue'
import { Avatar, Key } from '@element-plus/icons-vue'

const username = ref('')
const password = ref('')
</script>

<template>
  <div class="login-container">
    <div class="logo-panel"></div>

    <div class="login-form-wrap">
      <el-card class="login-card" shadow="always">
        <h2 class="form-title">南通遥感监测系统</h2>
        <div class="login-form">
          <div class="form-item-wrap">
            <el-input v-model="username" class="form-item" placeholder="请输入用户名">
              <template #prefix>
                <el-icon>
                  <Avatar />
                </el-icon>
              </template>
            </el-input>
          </div>
          <div class="form-item-wrap">
            <el-input v-model="password" class="form-item" placeholder="请输入密码" type="password" show-password>
              <template #prefix>
                <el-icon>
                  <Key />
                </el-icon>
              </template>
            </el-input>
          </div>
          <div class="form-item-wrap">
            <el-input v-model="password" class="form-item" placeholder="请再次输入密码" type="password" show-password>
              <template #prefix>
                <el-icon>
                  <Key />
                </el-icon>
              </template>
            </el-input>
          </div>
          <div class="action-row single-action-row">
            <el-button type="primary" class="action-btn" @click="$router.push('/signup')">注册完成</el-button>
          </div>
        </div>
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
  min-height: 420px;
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

@media (max-width: 992px) {
  .logo-panel {
    display: none;
  }

  .login-form-wrap {
    flex: 1;
  }
}

</style>