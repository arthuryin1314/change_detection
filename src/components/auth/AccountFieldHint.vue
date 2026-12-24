<script setup lang="ts">
defineProps<{ id: string }>()
</script>

<template>
  <span
    :id="id"
    class="account-field-hint"
  ><slot /></span>
</template>

<style scoped>
.account-field-hint {
  width: 100%;
  margin-top: 4px;
  color: var(--el-text-color-regular);
  font-size: 12px;
  line-height: 1.5;
}
</style>
