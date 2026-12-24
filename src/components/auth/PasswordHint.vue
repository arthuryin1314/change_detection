<script setup lang="ts">
import AccountFieldHint from './AccountFieldHint.vue'
import { newPasswordHint, passwordLengthHint } from '@/utils/auth/passwordRules'

defineProps<{ id: string; existing?: boolean }>()
</script>

<template>
  <AccountFieldHint :id="id">
    {{ existing ? passwordLengthHint : newPasswordHint }}
  </AccountFieldHint>
</template>
