<script setup lang="ts">
import { computed } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { buildSidebarMenu } from '@/router/menu'
import SidebarMenuItem from './SidebarMenuItem.vue'

const props = defineProps<{ canAccessAdmin: boolean }>()
const route = useRoute()
const router = useRouter()
const items = computed(() => buildSidebarMenu(router.options.routes, props.canAccessAdmin))
// 历史页等隐藏入口延续进入前的菜单选中项。
const activeMenu = computed<string>((previous = '') =>
  route.matched.at(-1)?.meta.menu ? route.path : previous,
)
</script>

<template>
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
      :default-active="activeMenu"
      router
    >
      <SidebarMenuItem
        v-for="item in items"
        :key="item.index"
        :item="item"
      />
    </el-menu>
  </aside>
</template>

<style scoped>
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

.menu-title {
  padding: 16px 18px 6px;
  font-size: 12px;
  color: #8a98ad;
  letter-spacing: 1px;
}

.layout-menu {
  border-right: none;
}
</style>
