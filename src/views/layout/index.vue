<script setup lang="ts">
import { computed, onMounted, shallowRef, watch } from 'vue'
import { isAxiosError } from 'axios'
import { accountActions } from './accountActions'
import { accountClosure } from './accountClosure'
import AccountClosureDialog from './components/AccountClosureDialog.vue'
import ChangePasswordDialog from './components/ChangePasswordDialog.vue'
import ProfileDialog from './components/ProfileDialog.vue'
import ChangePhoneDialog from './components/ChangePhoneDialog.vue'
import SidebarMenu from './components/SidebarMenu.vue'
import Breadcrumb from './components/Breadcrumb.vue'
import NotificationCenter from '@/views/notification/NotificationCenter.vue'
import { useRoute, useRouter } from 'vue-router'
import { Setting } from '@element-plus/icons-vue'
import { useUsersStore } from '@/stores/users'
import { useCurrentRouteAccess } from '@/router/guards'
import { storeToRefs } from 'pinia'

type UserCommand = 'revise' | 'logout' | 'password' | 'deleteUser'

defineOptions({
  name: 'LayoutPage'
})
// 页面初始化
const userStore = useUsersStore()
const route = useRoute()
const router = useRouter()
const { profileLoaded } = storeToRefs(userStore)
const { canAccessAdmin, canRenderRoute } = useCurrentRouteAccess()
const { actionPending, verification, retryVerification, endAccountSession, verifySession, clearVerification } = accountActions()
const {
  visible: closureVisible, checking: closureChecking, submitting: closureSubmitting,
  preview: closurePreview, message: closureMessage, open: openClosure,
  close: closeClosure, refresh: refreshClosure, confirm: confirmClosure,
} = accountClosure({ verifySession, clearVerification })
const accountOperationPending = computed(() => actionPending.value || closureVisible.value || closureSubmitting.value)

const keepAliveNames = computed(() =>
  router.getRoutes()
    .map(r => r.meta.componentName)
    .filter((name): name is string => Boolean(name))
)
const isNoPaddingContent = computed(() => ['/changeDetection/identification', '/changeDetection/compare'].includes(route.path))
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
const profileOpen = shallowRef(false)
const changePhoneOpen = shallowRef(false)
const passwordOpen = shallowRef(false)

function closeProfile() {
  changePhoneOpen.value = false
  profileOpen.value = false
}

watch(() => userStore.sessionVersion, () => {
  closeProfile()
  passwordOpen.value = false
}, { flush: 'sync' })

async function handleUserCommand(command: UserCommand) {
  if (command === 'revise') {
    profileOpen.value = true
  } else if (command === 'password') {
    passwordOpen.value = true
  } else if (!accountOperationPending.value) {
    if (command === 'deleteUser') await openClosure()
    else await endAccountSession()
  }
}

async function retryAccountVerification() {
  if (!accountOperationPending.value) await retryVerification()
}
</script>

<template>
  <div class="layout-page">
    <SidebarMenu :can-access-admin="canAccessAdmin" />

    <section class="layout-main">
      <header class="layout-header">
        <div class="header-left">
          <Breadcrumb />
        </div>

        <div class="header-right">
          <NotificationCenter :key="userStore.sessionVersion" />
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
                <el-dropdown-item
                  command="logout"
                  :disabled="accountOperationPending"
                >
                  退出登录
                </el-dropdown-item>
                <el-dropdown-item
                  command="deleteUser"
                  :disabled="accountOperationPending"
                >
                  注销账号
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
        <section
          v-if="verification"
          class="account-verification"
          role="status"
        >
          <span v-if="verification === 'checking'">正在核实当前登录状态…</span>
          <span v-else-if="verification === 'valid'">当前仍处于登录状态，无法确认账号是否已注销。请联系开发人员核实，先不要重复注销。</span>
          <template v-else>
            <span>暂时无法核实登录状态。请先不要重复注销，可以检查网络后点“重新核实”。</span>
            <button
              type="button"
              class="account-verification-retry"
              :disabled="accountOperationPending"
              @click="retryAccountVerification"
            >
              重新核实
            </button>
          </template>
        </section>
        <router-view v-slot="{ Component }">
          <keep-alive :include="keepAliveNames">
            <component
              :is="Component"
              v-if="canRenderRoute"
              :key="route.matched[1]?.name || route.name"
            />
          </keep-alive>
        </router-view>
      </main>
    </section>
  </div>
  <ProfileDialog
    v-if="profileOpen"
    @close="closeProfile"
    @retry="getInfo"
    @change-phone="changePhoneOpen = true"
  />
  <ChangePhoneDialog
    v-if="changePhoneOpen && userStore.token"
    @changed="changePhoneOpen = false"
    @close="changePhoneOpen = false"
  />
  <ChangePasswordDialog
    v-if="passwordOpen"
    @close="passwordOpen = false"
  />
  <AccountClosureDialog
    v-if="closureVisible"
    :checking="closureChecking"
    :submitting="closureSubmitting"
    :preview="closurePreview"
    :message="closureMessage"
    @close="closeClosure"
    @refresh="refreshClosure"
    @confirm="confirmClosure"
  />
</template>

<style scoped>
.layout-page {
  min-height: 100vh;
  display: flex;
  background: #f4f6fa;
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

.layout-content {
  padding: 20px;
}

.layout-content.no-padding {
  padding: 0;
}

.account-verification {
  padding: 12px 16px;
  margin-bottom: 12px;
  border-radius: 6px;
  background: var(--el-color-warning-light-9);
  color: var(--el-text-color-primary);
}

.account-verification-retry {
  margin-inline-start: 8px;
  padding: 4px 8px;
  border: 1px solid var(--el-border-color);
  border-radius: 4px;
  background: var(--el-bg-color);
  color: var(--el-color-primary);
  cursor: pointer;
}

@media (max-width: 600px) {
  .layout-header {
    justify-content: flex-end;
    padding-inline: 8px;
  }

  .header-left {
    display: none;
  }

  .header-right {
    gap: 6px;
  }
}
</style>
