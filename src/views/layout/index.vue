<script setup lang="ts">
import { newPasswordRules, oldPasswordRules } from '@/utils/auth/passwordRules'
import { computed, onMounted, ref, watch } from 'vue'
import { isAxiosError } from 'axios'
import { updatePassword, logout } from '@/api/auth/authentication'
import { updateUserInfo, deleteUser } from '@/api/user/accounts'
import PasswordHint from '@/components/auth/PasswordHint.vue'
import ChangePhoneDialog from './components/ChangePhoneDialog.vue'
import { useRoute, useRouter } from 'vue-router'
import {
  PieChart,
  View,
  QuestionFilled,
  HomeFilled,
  DataAnalysis,
  UserFilled,
  Setting
} from '@element-plus/icons-vue'
import { useUsersStore } from '@/stores/users'
import { storeToRefs } from 'pinia'
import { ElMessage, ElMessageBox } from 'element-plus'
import type { FormInstance, FormRules } from 'element-plus'
import { redirectToLogin } from '@/utils/http/request'
import type { UpdatePasswordPayload } from '@/types/auth/authentication'
import type { UpdateUserInfoPayload } from '@/types/user/accounts'

interface PasswordForm extends UpdatePasswordPayload {
  confirmPassword: string
}

type UserCommand = 'revise' | 'logout' | 'password' | 'deleteUser'

defineOptions({
  name: 'LayoutPage'
})
// 页面初始化
const userStore = useUsersStore()
const route = useRoute()
const router = useRouter()
const { profileLoaded } = storeToRefs(userStore)
const profileLoading = computed(() => !profileLoaded.value && userStore.profileLoading)

const keepAliveNames = computed(() =>
  router.getRoutes()
    .map(r => r.meta.componentName)
    .filter((name): name is string => Boolean(name))
)
const isNoPaddingContent = computed(() => ['/changeDetection/identification', '/changeDetection/compare'].includes(route.path))
const breadcrumbs = computed(() => {
  const matchedItems = route.matched
    .filter(item => item.name !== 'Layout' && item.meta?.title)
    .map(item => ({
      title: item.meta.title!,
      path: item.path,
    }))

  return [{ title: '首页', path: '/database' }, ...matchedItems]
})
async function getInfo() {
  try {
    await userStore.loadProfile()
  } catch (error) {
    if (!isAxiosError(error)) throw error
  }
}
onMounted(() => {
  if (!profileLoaded.value) void getInfo()
})
const avatarText = computed(() => userStore.userInfo?.username.charAt(0).toUpperCase() ?? '')
const isAdmin = computed(() => userStore.userInfo?.is_admin)
const phoneVerified = computed(() => profileLoaded.value ? userStore.userInfo?.phone_verified : undefined)
const showingUserManagement = computed(() => route.name === 'userManagement')
watch(() => showingUserManagement.value && profileLoaded.value && !isAdmin.value, accessDenied => {
  if (accessDenied) void router.replace('/database')
})
//用户信息设置和退出登录和修改密码
const formRef = ref<FormInstance>()
const passFormRef = ref<FormInstance>()
const dialogFormVisible = ref(false)
const changePhoneOpen = ref(false)
const passDialogFormVisible = ref(false)
const profileSubmitting = ref(false)
const passwordSubmitting = ref(false)
const userInfoForm = ref<UpdateUserInfoPayload>({
  username: '',
})
watch(profileLoaded, loaded => {
  if (loaded && userStore.userInfo) userInfoForm.value.username = userStore.userInfo.username
})
const passWordForm = ref<PasswordForm>({
  oldPassword: '',
  password: '',
  confirmPassword: ''
})
const userInfoRules: FormRules<UpdateUserInfoPayload> = {
  username: [{ required: true, message: '请输入用户名', trigger: 'blur' }],
}
const passWordRules: FormRules<PasswordForm> = {
  oldPassword: oldPasswordRules,
  password: newPasswordRules,
  confirmPassword: [
    { required: true, message: '请确认密码', trigger: 'blur' },
    {
      validator: (rule, value, callback) => {
        if (value !== passWordForm.value.password) {
          callback(new Error('两次输入的密码不一致'))
        } else {
          callback()
        }
      },
      trigger: 'blur'
    }
  ]
}
/**
 * 顶部用户下拉菜单的统一指令处理器
 * @param {'revise'|'logout'|'password'|'deleteUser'} command - 菜单项指令
 */
async function handleUserCommand(command: UserCommand) {
  if (command === 'revise') {
    userInfoForm.value.username = userStore.userInfo?.username ?? ''
    dialogFormVisible.value = true
  } else if (command === 'password') {
    passDialogFormVisible.value = true
  } else {
    const sessionVersion = userStore.sessionVersion
    const deleting = command === 'deleteUser'
    try {
      await ElMessageBox.confirm(
        deleting ? '确认删除用户么？此操作不可恢复' : '确定退出登录么',
        deleting ? '警告' : '提醒',
        {
          confirmButtonText: deleting ? '确认删除' : '确认退出登录',
          cancelButtonText: '取消',
          type: 'warning',
        },
      )
    } catch (action) {
      if (action !== 'cancel' && action !== 'close') throw action
      if (userStore.sessionVersion === sessionVersion) ElMessage.info(deleting ? '已取消删除' : '已取消')
      return
    }
    if (userStore.sessionVersion !== sessionVersion) return
    try {
      await (deleting ? deleteUser() : logout())
    } catch (error) {
      if (!isAxiosError(error)) throw error
      return
    }
    if (userStore.sessionVersion !== sessionVersion) return
    ElMessage.success(deleting ? '用户删除成功' : '退出登录')
    await redirectToLogin(sessionVersion)
  }
}
const formLabelWidth = '88px'
/**
 * 提交修改用户资料：校验通过后调接口并同步更新 store
 */
async function infoBtnOk() {
  if (!profileLoaded.value || profileSubmitting.value || !formRef.value) return

  const sessionVersion = userStore.sessionVersion
  profileSubmitting.value = true
  try {
    await formRef.value.validate(async (valid) => {
      if (!valid) {
        ElMessage.error('请填写完整信息')
        return
      }

      if (userStore.sessionVersion !== sessionVersion) return
      const user = await updateUserInfo(userInfoForm.value)
      if (userStore.updateProfile(user, sessionVersion)) dialogFormVisible.value = false
    })
  } catch (error) {
    if (!isAxiosError(error)) throw error
  } finally {
    profileSubmitting.value = false
  }
}

/**
 * 提交修改密码：校验通过后调接口，成功后重定向到登录页
 */
async function passBtnOk() {
  if (passwordSubmitting.value || !passFormRef.value) return

  const sessionVersion = userStore.sessionVersion
  passwordSubmitting.value = true
  try {
    await passFormRef.value.validate(async (valid) => {
      if (!valid) {
        ElMessage.error('请填写完整信息')
        return
      }

      if (userStore.sessionVersion !== sessionVersion) return
      const { oldPassword, password } = passWordForm.value
      await updatePassword({ oldPassword, password })
      if (userStore.sessionVersion !== sessionVersion) return
      ElMessage.success('修改密码成功')
      passDialogFormVisible.value = false
      await redirectToLogin(sessionVersion)
    })
  } catch (error) {
    if (!isAxiosError(error)) throw error
  } finally {
    passwordSubmitting.value = false
  }
}
</script>

<template>
  <div class="layout-page">
    <aside class="layout-aside">
      <div class="brand">
        <i class="iconfont icon-weixing brand-icon" />
        南通市检测系统
      </div>
      <div class="menu-title">
        核心业务
      </div>
      <el-menu
        class="layout-menu"
        router
      >
        <el-menu-item index="/database">
          <el-icon>
            <DataAnalysis />
          </el-icon>
          <span>遥感影像数据管理</span>
        </el-menu-item>
        <el-menu-item index="/modelDatabase">
          <el-icon>
            <View />
          </el-icon>
          <span>模型仓库</span>
        </el-menu-item>
        <el-sub-menu index="/changeDetection">
          <template #title>
            <el-icon>
              <View />
            </el-icon>
            <span>遥感影像分析模块</span>
          </template>
          <el-menu-item index="/changeDetection/compare">
            影像比对
          </el-menu-item>
          <el-menu-item index="/changeDetection/identification">
            地物识别
          </el-menu-item>
          <el-sub-menu index="/changeDetection/change-modes">
            <template #title>
              变化检测
            </template>
            <el-menu-item index="/changeDetection/change">
              地物分类对比
            </el-menu-item>
            <el-menu-item index="/changeDetection/binary-change">
              二值变化检测
            </el-menu-item>
          </el-sub-menu>
        </el-sub-menu>
        <el-menu-item index="/statistic">
          <el-icon>
            <PieChart />
          </el-icon>
          <span>变化检测结果统计分析</span>
        </el-menu-item>
        <el-menu-item
          v-if="profileLoaded && isAdmin"
          index="/userManagement"
        >
          <el-icon>
            <UserFilled />
          </el-icon>
          <span>用户管理</span>
        </el-menu-item>
      </el-menu>
    </aside>

    <section class="layout-main">
      <header class="layout-header">
        <div class="header-left">
          <el-breadcrumb separator=">">
            <el-breadcrumb-item
              v-for="(item, index) in breadcrumbs"
              :key="item.path"
              :to="index === breadcrumbs.length - 1 ? undefined : { path: item.path }"
            >
              <el-icon v-if="index === 0">
                <HomeFilled />
              </el-icon>
              <span class="crumb-text">{{ item.title }}</span>
            </el-breadcrumb-item>
          </el-breadcrumb>
        </div>

        <div class="header-right">
          <el-icon class="header-icon">
            <QuestionFilled />
          </el-icon>
          <button
            type="button"
            class="user-avatar-trigger"
            :class="{ 'is-admin': isAdmin }"
            aria-label="查看个人资料"
            @click="handleUserCommand('revise')"
          >
            <el-avatar
              :size="40"
              class="user-avatar"
            >
              {{ avatarText }}
            </el-avatar>
            <svg
              v-if="isAdmin"
              class="user-avatar-crown"
              viewBox="0 0 16 16"
              fill="none"
              stroke="currentColor"
              stroke-width="1.5"
              stroke-linecap="round"
              stroke-linejoin="round"
              aria-hidden="true"
            >
              <path d="M2.5 5.5 6 8l2-4 2 4 3.5-2.5-1.25 6.25h-8.5L2.5 5.5Zm2 8h7" />
            </svg>
          </button>
          <el-dropdown
            class="user-dropdown"
            popper-class="user-dropdown-menu"
            trigger="hover"
            @command="handleUserCommand"
          >
            <div class="dropdown-trigger">
              <el-icon class="dropdown-icon">
                <Setting />
              </el-icon>
            </div>
            <template #dropdown>
              <el-dropdown-menu>
                <el-dropdown-item command="revise">
                  修改用户资料
                </el-dropdown-item>
                <el-dropdown-item command="password">
                  修改密码
                </el-dropdown-item>
                <el-dropdown-item command="logout">
                  退出登录
                </el-dropdown-item>
                <el-dropdown-item command="deleteUser">
                  删除用户
                </el-dropdown-item>
              </el-dropdown-menu>
            </template>
          </el-dropdown>
        </div>
      </header>

      <main
        class="layout-content"
        :class="{ 'no-padding': isNoPaddingContent }"
      >
        <router-view v-slot="{ Component }">
          <keep-alive :include="keepAliveNames">
            <component
              :is="Component"
              v-if="!showingUserManagement || (profileLoaded && isAdmin)"
              :key="route.matched[1]?.name || route.name"
            />
          </keep-alive>
        </router-view>
      </main>
    </section>
  </div>
  <el-dialog
    v-model="dialogFormVisible"
    title="修改用户资料"
    width="min(520px, calc(100% - 32px))"
    class="profile-dialog"
    :show-close="!profileSubmitting"
    :close-on-click-modal="!profileSubmitting"
    :close-on-press-escape="!profileSubmitting"
    @close="formRef?.clearValidate()"
  >
    <el-form
      ref="formRef"
      :model="userInfoForm"
      :rules="userInfoRules"
      :disabled="!profileLoaded || profileSubmitting"
      class="profile-form"
      label-position="right"
    >
      <el-form-item
        label="用户名"
        :label-width="formLabelWidth"
        prop="username"
        class="profile-form-item"
      >
        <el-input
          v-model="userInfoForm.username"
          autocomplete="off"
        />
      </el-form-item>
      <el-form-item
        label="手机号"
        :label-width="formLabelWidth"
        class="profile-form-item"
      >
        <el-input
          :model-value="userStore.userInfo?.telNum"
          :aria-describedby="phoneVerified === undefined ? undefined : 'profile-phone-verification'"
          readonly
        />
        <span
          v-if="phoneVerified !== undefined"
          id="profile-phone-verification"
        >{{ phoneVerified ? '已验证' : '未验证' }}</span>
        <el-button
          class="change-phone-trigger"
          link
          type="primary"
          @click="changePhoneOpen = true"
        >
          更换手机号
        </el-button>
      </el-form-item>
      <el-form-item
        v-if="isAdmin !== undefined"
        label="身份"
        :label-width="formLabelWidth"
        class="profile-form-item"
      >
        <span>{{ isAdmin ? '管理员' : '普通用户' }}</span>
      </el-form-item>
    </el-form>
    <template #footer>
      <div class="dialog-footer">
        <el-button
          v-if="!profileLoaded && !profileLoading"
          type="primary"
          @click="getInfo"
        >
          重试
        </el-button>
        <el-button
          v-else
          type="primary"
          :loading="profileLoading"
          :disabled="!profileLoaded || profileSubmitting"
          @click="infoBtnOk"
        >
          确认
        </el-button>
        <el-button
          :disabled="profileSubmitting"
          @click="dialogFormVisible = false"
        >
          取消
        </el-button>
      </div>
    </template>
    <ChangePhoneDialog
      v-if="changePhoneOpen && userStore.token"
      @changed="changePhoneOpen = false"
      @close="changePhoneOpen = false"
    />
  </el-dialog>
  <el-dialog
    v-model="passDialogFormVisible"
    title="修改密码"
    width="min(520px, calc(100% - 32px))"
    class="profile-dialog"
    :show-close="!passwordSubmitting"
    :close-on-click-modal="!passwordSubmitting"
    :close-on-press-escape="!passwordSubmitting"
    @close="passFormRef?.resetFields()"
  >
    <el-form
      ref="passFormRef"
      :model="passWordForm"
      :rules="passWordRules"
      :disabled="passwordSubmitting"
      class="profile-form"
      label-position="right"
      label-width="120px"
    >
      <el-form-item
        label="原密码"
        prop="oldPassword"
        class="profile-form-item"
      >
        <el-input
          v-model="passWordForm.oldPassword"
          autocomplete="off"
          type="password"
          show-password
        />
      </el-form-item>
      <el-form-item
        label="新密码"
        prop="password"
        class="profile-form-item"
        inline-message
      >
        <el-input
          v-model="passWordForm.password"
          autocomplete="off"
          aria-describedby="change-password-hint"
          type="password"
          show-password
        />
        <PasswordHint id="change-password-hint" />
      </el-form-item>
      <el-form-item
        label="确认新密码"
        prop="confirmPassword"
        class="profile-form-item"
      >
        <el-input
          v-model="passWordForm.confirmPassword"
          autocomplete="off"
          type="password"
          show-password
        />
      </el-form-item>
    </el-form>
    <template #footer>
      <div class="dialog-footer">
        <el-button
          type="primary"
          :disabled="passwordSubmitting"
          @click="passBtnOk"
        >
          确认
        </el-button>
        <el-button
          :disabled="passwordSubmitting"
          @click="passDialogFormVisible = false"
        >
          取消
        </el-button>
      </div>
    </template>
  </el-dialog>
</template>

<style scoped>
.layout-page {
  min-height: 100vh;
  display: flex;
  background: #f4f6fa;
}

.layout-aside {
  width: 230px;
  border-right: 1px solid #e8edf2;
  background: #fff;
}

.brand {
  height: 74px;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 0 16px;
  border-bottom: 1px solid #eef2f6;
}

.brand-icon {
  width: 34px;
  height: 34px;
  border-radius: 8px;
  background: #409eff;
  color: #fff;
  display: flex;
  justify-content: center;
  align-items: center;
  font-weight: 700;
  font-size: 20px;
  line-height: 1;
}

.brand-title {
  font-size: 18px;
  font-weight: 600;
  color: #25324b;
}

.brand-sub {
  font-size: 12px;
  color: #a0afc5;
}

.menu-title {
  padding: 16px 18px 6px;
  font-size: 12px;
  color: #8a98ad;
  letter-spacing: 1px;
}

.layout-menu {
  border-right: none;
}

.layout-main {
  flex: 1;
  min-width: 0;
}

.layout-header {
  height: 74px;
  padding: 0 28px;
  border-bottom: 1px solid #e8edf2;
  background: #fff;
  display: flex;
  justify-content: space-between;
  align-items: center;
}


.header-right {
  justify-self: end;
  display: flex;
  align-items: center;
  gap: 14px;
}

.header-icon {
  font-size: 36px;
  color: #70829b;
  cursor: pointer;
}

.user-avatar-trigger {
  position: relative;
  display: inline-flex;
  padding: 0;
  border: 0;
  border-radius: 50%;
  background: none;
  cursor: pointer;
}

.user-avatar-trigger.is-admin {
  color: #d28a22;
  box-shadow: 0 0 0 1px #fff, 0 0 0 2px currentColor;
}

.user-avatar-trigger:focus-visible {
  outline: 2px solid var(--el-color-primary);
  outline-offset: 4px;
}

.user-avatar-crown {
  position: absolute;
  top: -6px;
  right: -5px;
  width: 16px;
  height: 16px;
  border-radius: 50%;
  background: #fff;
}

.user-avatar :deep(.el-avatar__text) {
  font-size: 32px;
  font-weight: 800;
}

.user-dropdown {
  display: flex;
  align-items: center;
}

.dropdown-trigger {
  width: 36px;
  height: 36px;
  border-radius: 8px;
  border: 1px solid #e8edf2;
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition: all 0.2s;
}

.dropdown-trigger:hover {
  border-color: transparent;
  background: #f4f6fa;
}

.dropdown-trigger:focus,
.dropdown-trigger:focus-visible {
  outline: none;
  box-shadow: none;
}

:deep(.user-dropdown .el-tooltip__trigger:focus),
:deep(.user-dropdown .el-tooltip__trigger:focus-visible) {
  outline: none;
  box-shadow: none;
}

.dropdown-icon {
  font-size: 18px;
  color: #70829b;
}

:deep(.user-dropdown-menu) {
  border-radius: 10px;
  padding: 6px;
}

:deep(.user-dropdown-menu .el-dropdown-menu__item) {
  border-radius: 6px;
  min-width: 120px;
}

.crumb-text {
  margin-left: 4px;
}

.layout-content {
  padding: 20px;
}

.layout-content.no-padding {
  padding: 0;
}

:deep(.profile-dialog .el-dialog) {
  border-radius: 12px;
}

:deep(.profile-dialog .el-dialog__header) {
  margin-right: 0;
  padding: 20px 24px 12px;
  border-bottom: 1px solid #eef2f6;
}

:deep(.profile-dialog .el-dialog__title) {
  font-size: 16px;
  font-weight: 600;
  color: #25324b;
}

:deep(.profile-dialog .el-dialog__body) {
  padding: 18px 24px 8px;
}

.profile-form {
  padding-right: 12px;
}

.profile-form-item {
  margin-bottom: 18px;
}

.change-phone-trigger {
  margin-left: 12px;
}

:deep(.profile-form .el-form-item__label) {
  color: #53627a;
  font-weight: 500;
}

:deep(.profile-form .el-input__wrapper) {
  width: 100%;
}

:deep(.profile-dialog .el-dialog__footer) {
  padding: 8px 24px 20px;
  border-top: 1px solid #f2f5f9;
}

.dialog-footer {
  display: flex;
  justify-content: flex-end;
  gap: 10px;
}

@media (max-width: 600px) {
  .layout-header {
    justify-content: flex-end;
    padding-inline: 8px;
  }

  .header-left,
  .header-icon {
    display: none;
  }

  .header-right {
    gap: 6px;
  }
}
</style>
