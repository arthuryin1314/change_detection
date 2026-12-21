<script setup lang="ts">
import { computed, reactive, useTemplateRef, watch } from 'vue'
import { isAxiosError } from 'axios'
import { ElMessage } from 'element-plus'
import type { FormInstance, FormRules } from 'element-plus'
import { updateUserInfo } from '@/api/user/accounts'
import { useAuthSubmit } from '@/composables/auth/useAuthSubmit'
import { useUsersStore } from '@/stores/users'
import type { UpdateUserInfoPayload } from '@/types/user/accounts'

const emit = defineEmits<{ close: []; retry: []; changePhone: [] }>()
const users = useUsersStore()
const form = reactive<UpdateUserInfoPayload>({ username: users.userInfo?.username ?? '' })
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

async function submit() {
  if (!users.profileLoaded) return
  await run(async isCurrent => {
    const sessionVersion = users.sessionVersion
    const valid = await formRef.value?.validate(() => {})
    if (!isCurrent()) return
    if (!valid) {
      ElMessage.error('请填写完整信息')
      return
    }
    try {
      const user = await updateUserInfo(form)
      if (isCurrent() && users.updateProfile(user, sessionVersion)) emit('close')
    } catch (cause) {
      if (!isAxiosError(cause)) throw cause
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
          autocomplete="off"
        />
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
</style>
