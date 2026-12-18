<script setup lang="ts">
import { computed } from 'vue'
import { useRoute } from 'vue-router'
import { HomeFilled } from '@element-plus/icons-vue'

const route = useRoute()
const items = computed(() => [
  { title: '首页', path: '/database' },
  ...route.matched.flatMap(({ name, path, meta }) =>
    name !== 'Layout' && meta.title ? [{ title: meta.title, path }] : [],
  ),
])
</script>

<template>
  <el-breadcrumb separator=">">
    <el-breadcrumb-item
      v-for="(item, index) in items"
      :key="index"
      :to="index === items.length - 1 ? undefined : { path: item.path }"
    >
      <el-icon v-if="index === 0">
        <HomeFilled />
      </el-icon>
      <span class="crumb-text">{{ item.title }}</span>
    </el-breadcrumb-item>
  </el-breadcrumb>
</template>

<style scoped>
.crumb-text {
  margin-left: 4px;
}
</style>
