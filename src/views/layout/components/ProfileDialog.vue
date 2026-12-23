<script setup lang="ts">
import { computed, reactive, shallowRef, useTemplateRef, watch } from 'vue'
import type { FormInstance, FormRules } from 'element-plus'
import { updateUserInfo } from '@/api/user/accounts'
import { useAuthSubmit } from '@/composables/auth/useAuthSubmit'
import { useUsersStore } from '@/stores/users'
import type { UpdateUserInfoPayload } from '@/types/user/accounts'
import { getRequestError, isWriteOutcomeUnconfirmed } from '@/utils/http/apiError'

const emit = defineEmits<{ close: []; retry: []; changePhone: [] }>()
const users = useUsersStore()
const form = reactive<UpdateUserInfoPayload>({ username: users.userInfo?.username ?? '' })
const usernameError = shallowRef<string | null>(null)
const saveError = shallowRef<string | null>(null)
const formRef = useTemplateRef<FormInstance>('formRef')
const { submitting, run } = useAuthSubmit(() => users.sessionVersion)
const loading = computed(() => !users.profileLoaded && users.profileLoading)
const phoneVerified = computed(() => users.profileLoaded ? users.userInfo?.phone_verified : undefined)
const rules: FormRules<UpdateUserInfoPayload> = {
  username: [{ required: true, message: '请输入用户名', trigger: 'blur' }],
}

watch(() => users.profileLoaded, loaded => {
  if (loaded && users.userInfo) form.username = users.userInfo.username
})
watch(() => form.username, () => { usernameError.value = null })

async function submit() {
  if (!users.profileLoaded) return
  await run(async isCurrent => {
    const sessionVersion = users.sessionVersion
    const valid = await formRef.value?.validate(() => {})
    if (!isCurrent()) return
    if (!valid) return
    usernameError.value = null
    saveError.value = null
    try {
      const user = await updateUserInfo(form)
      if (isCurrent() && users.updateProfile(user, sessionVersion)) emit('close')
    } catch (cause) {
      if (!isCurrent()) return
      const failure = getRequestError(cause, '暂时无法保存用户资料，请稍后再点“确认”。')
      if (failure.notified || failure.kind === 'cancelled') return
      if (failure.data?.field === 'username') {
        usernameError.value = failure.data.error_code === 'DATA_CONFLICT'
          ? '用户名已存在，请换一个用户名。'
          : failure.message
      } else if (isWriteOutcomeUnconfirmed(failure)) {
        const reason = failure.kind === 'server' ? `${failure.message}。` : ''
        saveError.value = `${reason}暂时无法确认用户名是否已保存。你填写的内容仍在本页，可以刷新页面后在“修改用户资料”核对用户名。`
      } else {
        saveError.value = `${failure.message.replace(/[。！]$/, '')}。你填写的内容仍在本页。`
      }
    }
  })
}
</script>

<template>
  <el-dialog
    :model-value="true"
    title="修改用户资料"
    width="min(520px, calc(100% - 32px))"
    class="profile-dialog"
    :show-close="!submitting"
    :close-on-click-modal="!submitting"
    :close-on-press-escape="!submitting"
    @update:model-value="emit('close')"
  >
    <el-form
      ref="formRef"
      :model="form"
      :rules="rules"
      :disabled="!users.profileLoaded || submitting"
      class="profile-form"
      label-position="right"
      label-width="88px"
    >
      <el-form-item
        label="用户名"
        prop="username"
        class="profile-form-item"
      >
        <el-input
          v-model="form.username"
          :aria-invalid="usernameError !== null"
          :aria-describedby="usernameError === null ? undefined : 'profile-username-error'"
          autocomplete="off"
        />
        <p
          v-if="usernameError !== null"
          id="profile-username-error"
          role="alert"
          class="profile-error"
        >
          {{ usernameError }}
        </p>
      </el-form-item>
      <el-form-item
        label="手机号"
        class="profile-form-item"
      >
        <el-input
          :model-value="users.userInfo?.telNum"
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
          @click="emit('changePhone')"
        >
          更换手机号
        </el-button>
      </el-form-item>
      <el-form-item
        v-if="users.userInfo?.is_admin !== undefined"
        label="身份"
        class="profile-form-item"
      >
        <span>{{ users.userInfo.is_admin ? '管理员' : '普通用户' }}</span>
      </el-form-item>
    </el-form>
    <p
      v-if="saveError !== null"
      role="alert"
      class="profile-error"
    >
      {{ saveError }}
    </p>
    <template #footer>
      <div class="dialog-footer">
        <el-button
          v-if="!users.profileLoaded && !loading"
          type="primary"
          @click="emit('retry')"
        >
          重试
        </el-button>
        <el-button
          v-else
          type="primary"
          :loading="loading"
          :disabled="!users.profileLoaded || submitting"
          @click="submit"
        >
          确认
        </el-button>
        <el-button
          :disabled="submitting"
          @click="emit('close')"
        >
          取消
        </el-button>
      </div>
    </template>
  </el-dialog>
</template>

<style scoped src="./accountDialog.css"></style>

<style scoped>
.change-phone-trigger {
  margin-left: 12px;
}
.profile-error { margin: 4px 0 0; color: var(--el-color-danger); width: 100%; }
</style>
