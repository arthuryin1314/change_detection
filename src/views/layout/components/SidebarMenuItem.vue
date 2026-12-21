<script setup lang="ts">
import type { SidebarMenuItem as MenuItem } from '@/router/menu'

defineOptions({ name: 'SidebarMenuItem' })
defineProps<{ item: MenuItem }>()
</script>

<template>
  <el-sub-menu
    v-if="item.children"
    :index="item.index"
  >
    <template #title>
      <el-icon v-if="item.icon">
        <component :is="item.icon" />
      </el-icon>
      <span>{{ item.title }}</span>
    </template>
    <SidebarMenuItem
      v-for="child in item.children"
      :key="child.index"
      :item="child"
    />
  </el-sub-menu>
  <el-menu-item
    v-else
    :index="item.index"
  >
    <el-icon v-if="item.icon">
      <component :is="item.icon" />
    </el-icon>
    <span v-if="item.icon">{{ item.title }}</span>
    <template v-else>
      {{ item.title }}
    </template>
  </el-menu-item>
</template>
