<script setup>
import { computed, onMounted,ref } from 'vue'
import { getUserInfo } from '@/api/users'
import { useRoute } from 'vue-router'
import {
    PieChart,
    View,
    Tools,
    QuestionFilled,
    HomeFilled,
    DataAnalysis
} from '@element-plus/icons-vue'

defineOptions({
    name: 'LayoutPage'
})
// 页面初始化
const userInfo = ref({})
const route = useRoute()
const breadcrumbs = computed(() => {
    const matchedItems = route.matched
        .filter(item => item.name !== 'Layout' && item.meta?.title)
        .map(item => ({
            title: item.meta.title,
            path: item.path,
        }))

    return [{ title: '首页', path: '/database' }, ...matchedItems]
})

onMounted(async () => {
    const res=await getUserInfo()
    console.log(res.data.data);
    userInfo.value=res.data.data
})
</script>

<template>
    <div class="layout-page">
        <aside class="layout-aside">
            <div class="brand">
                <i class="iconfont icon-weixing brand-icon"></i>
                南通市检测系统
            </div>
            <div class="menu-title">核心业务</div>
            <el-menu default-active="/database" class="layout-menu" router>
                <el-menu-item index="/database">
                    <el-icon><DataAnalysis /></el-icon>
                    <span>数据管理</span>
                </el-menu-item>
                <el-sub-menu index="/changeDetection">
                    <template #title>
                        <el-icon><View /></el-icon>
                        <span>变化检测</span>
                    </template>
                    <el-menu-item index="/compare">影像比对</el-menu-item>
                    <el-menu-item index="/identification">地物识别</el-menu-item>
                    <el-menu-item index="/change">变化检测</el-menu-item>
                </el-sub-menu>
                <el-menu-item index="/statistic">
                    <el-icon><PieChart /></el-icon>
                    <span>统计分析</span>
                </el-menu-item>
                <el-menu-item index="/settings">
                    <el-icon><Tools /></el-icon>
                    <span>系统设置</span>
                </el-menu-item>
            </el-menu>
        </aside>

        <section class="layout-main">
            <header class="layout-header">
                <div class="header-left">
                    <el-breadcrumb separator=">">
                        <el-breadcrumb-item
                            v-for="(item, index) in breadcrumbs"
                            :key="item.path"
                            :to="index === breadcrumbs.length - 1 ? undefined : { path: item.path }"
                        >
                            <el-icon v-if="index === 0"><HomeFilled /></el-icon>
                            <span class="crumb-text">{{ item.title }}</span>
                        </el-breadcrumb-item>
                    </el-breadcrumb>
                </div>

                <div class="header-right">
                    <el-icon class="header-icon"><QuestionFilled /></el-icon>
                    <el-avatar :size="50">{{userInfo.username}}</el-avatar>
                </div>
            </header>

            <main class="layout-content">
                <router-view />
            </main>
        </section>
    </div>
</template>

<style scoped>
.layout-page {
    min-height: 100vh;
    display: flex;
    background: #f4f6fa;
}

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

.brand-title {
    font-size: 18px;
    font-weight: 600;
    color: #25324b;
}

.brand-sub {
    font-size: 12px;
    color: #a0afc5;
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

.header-icon {
    font-size: 36px;
    color: #70829b;
    cursor: pointer;
}

.crumb-text {
    margin-left: 4px;
}

.layout-content {
    padding: 20px;
}
</style>