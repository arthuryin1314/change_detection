<script setup lang="ts">
import { newPasswordHint } from '@/utils/auth/passwordRules'
</script>

<template>
  <span class="password-hint">{{ newPasswordHint }}</span>
</template>

<style scoped>
.password-hint {
  width: 100%;
  margin-top: 4px;
  color: var(--el-text-color-regular);
  font-size: 12px;
  line-height: 1.5;
}
</style>
