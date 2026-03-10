<script setup>
import { computed, onMounted, ref } from 'vue'
import { getUserInfo } from '@/api/users'
import { useRoute } from 'vue-router'
import {
    PieChart,
    View,
    Tools,
    QuestionFilled,
    HomeFilled,
    DataAnalysis,
    Setting
} from '@element-plus/icons-vue'
import { useUsersStore } from '@/stores/users'
defineOptions({
    name: 'LayoutPage'
})
// 页面初始化
const userStore = useUsersStore()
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
    const res = await getUserInfo()
    console.log(res.data.data);
    userInfo.value = res.data.data
    userStore.userInfo = res.data.data
})
//用户信息设置和退出登录
const formRef = ref(null)
const dialogFormVisible = ref(false)
const form = ref({
    username: userStore.userInfo.username,
    telNum: userStore.userInfo.telNum,
    password: userStore.userInfo.password,
    confirmPassword: userStore.userInfo.password
})
const rules = ref({
    username: [{ required: true, message: '请输入用户名', trigger: 'blur' }],
    telNum: [{ required: true, message: '请输入电话号码', trigger: 'blur' }],
    password: [{ required: true, message: '请输入密码', trigger: 'blur' }],
    confirmPassword: [
        { required: true, message: '请确认密码', trigger: 'blur' },
        {
            validator: (rule, value, callback) => {
                if (value !== form.value.password) {
                    callback(new Error('两次输入的密码不一致'))
                } else {
                    callback()
                }
            },
            trigger: 'blur'
        }
    ]
})
function handleUserCommand(command) {
    if (command === 'revise') {
        // 处理修改用户资料的逻辑
        dialogFormVisible.value = true
    } else if (command === 'logout') {
        // 处理退出登录的逻辑
        console.log('退出登录')
    }
}
function btnCancle(){
    formRef.value.resetFields()
    dialogFormVisible.value = false
}
const formLabelWidth = '88px'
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
                    <el-icon>
                        <DataAnalysis />
                    </el-icon>
                    <span>遥感影像数据管理</span>
                </el-menu-item>
                <el-sub-menu index="/changeDetection">
                    <template #title>
                        <el-icon>
                            <View />
                        </el-icon>
                        <span>遥感影像变化检测</span>
                    </template>
                    <el-menu-item index="/compare">影像比对</el-menu-item>
                    <el-menu-item index="/identification">地物识别</el-menu-item>
                    <el-menu-item index="/change">变化检测</el-menu-item>
                </el-sub-menu>
                <el-menu-item index="/statistic">
                    <el-icon>
                        <PieChart />
                    </el-icon>
                    <span>变化检测结果统计分析</span>
                </el-menu-item>
                <el-menu-item index="/settings">
                    <el-icon>
                        <Tools />
                    </el-icon>
                    <span>系统设置</span>
                </el-menu-item>
            </el-menu>
        </aside>

        <section class="layout-main">
            <header class="layout-header">
                <div class="header-left">
                    <el-breadcrumb separator=">">
                        <el-breadcrumb-item v-for="(item, index) in breadcrumbs" :key="item.path"
                            :to="index === breadcrumbs.length - 1 ? undefined : { path: item.path }">
                            <el-icon v-if="index === 0">
                                <HomeFilled />
                            </el-icon>
                            <span class="crumb-text">{{ item.title }}</span>
                        </el-breadcrumb-item>
                    </el-breadcrumb>
                </div>

                <div class="header-right">
                    <el-icon class="header-icon">
                        <QuestionFilled />
                    </el-icon>
                    <el-avatar :size="50">{{ userInfo.username }}</el-avatar>
                    <el-dropdown class="user-dropdown" popper-class="user-dropdown-menu" trigger="hover"
                        @command="handleUserCommand">
                        <div class="dropdown-trigger">
                            <el-icon class="dropdown-icon">
                                <Setting />
                            </el-icon>
                        </div>
                        <template #dropdown>
                            <el-dropdown-menu>
                                <el-dropdown-item command="revise">修改用户资料</el-dropdown-item>
                                <el-dropdown-item command="logout">退出登录</el-dropdown-item>
                            </el-dropdown-menu>
                        </template>
                    </el-dropdown>
                </div>
            </header>

            <main class="layout-content">
                <router-view />
            </main>
        </section>
    </div>
    <el-dialog v-model="dialogFormVisible" title="修改用户资料" width="520" class="profile-dialog">
        <el-form :model="form" :rules="rules" :data="form" ref="formRef" class="profile-form" label-position="right">
            <el-form-item label="用户名" :label-width="formLabelWidth" prop="username" class="profile-form-item">
                <el-input v-model="form.username" autocomplete="off" />
            </el-form-item>
            <el-form-item label="电话号码" :label-width="formLabelWidth" prop="telNum" class="profile-form-item">
                <el-input v-model="form.telNum" autocomplete="off" />
            </el-form-item>
            <el-form-item label="密码" :label-width="formLabelWidth" prop="password" class="profile-form-item">
                <el-input v-model="form.password" autocomplete="off" type="password" show-password/>
            </el-form-item>
            <el-form-item label="确认密码" :label-width="formLabelWidth" prop="confirmPassword" class="profile-form-item">
                <el-input v-model="form.confirmPassword" autocomplete="off" type="password" show-password/>
            </el-form-item>
        </el-form>
        <template #footer>
            <div class="dialog-footer">
                <el-button type="primary" @click="dialogFormVisible = false">
                    确认
                </el-button>
                <el-button @click="btnCancle">取消</el-button>
            </div>
        </template>
    </el-dialog>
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

.user-dropdown {
    display: flex;
    align-items: center;
}

.dropdown-trigger {
    width: 36px;
    height: 36px;
    border-radius: 8px;
    border: 1px solid #e8edf2;
    display: flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    transition: all 0.2s;
}

.dropdown-trigger:hover {
    border-color: #d4dde8;
    background: #f4f6fa;
}

.dropdown-icon {
    font-size: 18px;
    color: #70829b;
}

:deep(.user-dropdown-menu) {
    border-radius: 10px;
    padding: 6px;
}

:deep(.user-dropdown-menu .el-dropdown-menu__item) {
    border-radius: 6px;
    min-width: 120px;
}

.crumb-text {
    margin-left: 4px;
}

.layout-content {
    padding: 20px;
}

:deep(.profile-dialog .el-dialog) {
    border-radius: 12px;
}

:deep(.profile-dialog .el-dialog__header) {
    margin-right: 0;
    padding: 20px 24px 12px;
    border-bottom: 1px solid #eef2f6;
}

:deep(.profile-dialog .el-dialog__title) {
    font-size: 16px;
    font-weight: 600;
    color: #25324b;
}

:deep(.profile-dialog .el-dialog__body) {
    padding: 18px 24px 8px;
}

.profile-form {
    padding-right: 12px;
}

.profile-form-item {
    margin-bottom: 18px;
}

:deep(.profile-form .el-form-item__label) {
    color: #53627a;
    font-weight: 500;
}

:deep(.profile-form .el-input__wrapper) {
    width: 100%;
}

:deep(.profile-dialog .el-dialog__footer) {
    padding: 8px 24px 20px;
    border-top: 1px solid #f2f5f9;
}

.dialog-footer {
    display: flex;
    justify-content: flex-end;
    gap: 10px;
}
</style>