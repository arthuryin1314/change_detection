<script setup lang="ts">
import { shallowRef, watch } from 'vue'
import { ElMessage } from 'element-plus'
import { listManagedUsers, promoteUser } from '@/api/user/accounts'
import { useAuthSubmit } from '@/composables/auth/useAuthSubmit'
import { useUsersStore } from '@/stores/users'
import type { ManagedUser, UserRoleFilter } from '@/types/user/accounts'
import { getApiErrorMessage, getRequestError, isWriteOutcomeUnconfirmed } from '@/utils/http/apiError'

const roleFilter = shallowRef<UserRoleFilter>('all')
const users = shallowRef<ManagedUser[]>([])
const reload = shallowRef(0)
const loading = shallowRef(false)
const listError = shallowRef('')
const promotionTarget = shallowRef<ManagedUser | null>(null)
const promotionError = shallowRef('')
const usersStore = useUsersStore()
const { submitting: promoting, run } = useAuthSubmit(() => usersStore.sessionVersion, () => promotionTarget.value)

watch([roleFilter, reload], async ([role], _previous, onCleanup) => {
  const controller = new AbortController()
  onCleanup(() => controller.abort())
  users.value = []
  loading.value = true
  listError.value = ''
  try {
    const result = await listManagedUsers(role, controller.signal)
    if (!controller.signal.aborted) users.value = result
  } catch (error) {
    if (!controller.signal.aborted) listError.value = getApiErrorMessage(error, '用户列表加载失败')
  } finally {
    if (!controller.signal.aborted) loading.value = false
  }
}, { immediate: true })

async function confirmPromotion() {
  const target = promotionTarget.value
  if (!target) return
  await run(async isCurrent => {
    promotionError.value = ''
    try {
      await promoteUser(target.id)
      if (!isCurrent()) return
      promotionTarget.value = null
      reload.value++
      ElMessage.success(`已为“${target.username}”开通管理员权限，可管理模型并给其他用户开通同样的权限。`)
    } catch (error) {
      if (!isCurrent()) return
      const failure = getRequestError(error, '未能开通管理员权限，请稍后再点“确认升级”。')
      if (failure.notified || failure.kind === 'cancelled') return
      if (isWriteOutcomeUnconfirmed(failure)) {
        promotionTarget.value = null
        roleFilter.value = 'all'
        reload.value++
        const reason = failure.kind === 'server' ? `${failure.message}。` : ''
        ElMessage.warning(`${reason}暂时无法确认授权结果。请先在“用户管理”核对“${target.username}”的身份，避免重复授权。`)
      } else if (failure.status === 404) {
        promotionTarget.value = null
        reload.value++
        ElMessage.warning(failure.message)
      } else {
        promotionError.value = failure.message
      }
    }
  })
}

watch(promotionTarget, () => { promotionError.value = '' })
</script>

<template>
  <el-card shadow="never">
    <h1 class="page-title">
      用户管理
    </h1>
    <p class="page-note">
      管理员可按身份查看账号，并为普通用户开通管理员权限。
    </p>
    <el-radio-group
      v-model="roleFilter"
      aria-label="按身份筛选账号"
    >
      <el-radio value="all">
        全部
      </el-radio>
      <el-radio value="user">
        普通用户
      </el-radio>
      <el-radio value="admin">
        管理员
      </el-radio>
    </el-radio-group>
    <p
      v-if="loading"
      role="status"
    >
      正在加载用户列表…
    </p>
    <div
      v-else-if="listError"
      class="list-error"
      role="alert"
    >
      {{ listError }}
      <el-button
        link
        type="primary"
        @click="reload++"
      >
        重试
      </el-button>
    </div>
    <p v-else-if="users.length === 0">
      暂无符合条件的账号
    </p>
    <table
      v-else
      class="user-table"
      aria-label="用户列表"
    >
      <thead>
        <tr>
          <th scope="col">
            用户名
          </th>
          <th scope="col">
            身份
          </th>
          <th scope="col">
            操作
          </th>
        </tr>
      </thead>
      <tbody>
        <tr
          v-for="user in users"
          :key="user.id"
        >
          <td>{{ user.username }}</td>
          <td>{{ user.is_admin ? '管理员' : '普通用户' }}</td>
          <td>
            <el-button
              v-if="!user.is_admin"
              link
              type="primary"
              :disabled="promoting"
              @click="promotionTarget = user"
            >
              升级为管理员
            </el-button>
          </td>
        </tr>
      </tbody>
    </table>
  </el-card>

  <el-dialog
    :model-value="promotionTarget !== null"
    title="升级为管理员"
    width="min(420px, calc(100% - 32px))"
    :show-close="!promoting"
    :close-on-click-modal="!promoting"
    :close-on-press-escape="!promoting"
    @update:model-value="promotionTarget = null"
  >
    <p class="promotion-confirmation">
      确定允许“{{ promotionTarget?.username }}”管理模型，并给其他用户开通同样的权限吗？
    </p>
    <p class="page-note">
      取消后返回用户列表。
    </p>
    <p
      v-if="promotionError"
      class="list-error"
      role="alert"
    >
      {{ promotionError }}
    </p>
    <template #footer>
      <el-button
        :disabled="promoting"
        @click="promotionTarget = null"
      >
        取消
      </el-button>
      <el-button
        type="primary"
        :loading="promoting"
        @click="confirmPromotion"
      >
        确认升级
      </el-button>
    </template>
  </el-dialog>
</template>

<style scoped>
.page-title {
  margin: 0 0 12px;
  font-size: 20px;
}

.page-note {
  margin: 0 0 12px;
  color: var(--el-text-color-regular);
  line-height: 1.5;
}

.promotion-confirmation {
  margin: 0 0 8px;
  overflow-wrap: anywhere;
}

.list-error {
  margin-top: 16px;
  color: var(--el-color-danger);
}

.user-table {
  width: 100%;
  margin-top: 16px;
  border-collapse: collapse;
  font-size: var(--el-font-size-base);
  text-align: left;
}

.user-table :is(th, td) {
  padding: 12px;
  border-bottom: 1px solid var(--el-border-color-lighter);
}

.user-table th {
  color: var(--el-text-color-secondary);
  background: var(--el-fill-color-light);
}
</style>
