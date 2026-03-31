<script setup>
import { onMounted, ref } from 'vue'
import { Pointer } from '@element-plus/icons-vue'
import { getImageList } from '@/api/images'
//======静态页面搭建
// 下拉选择框的值
const value = ref('')
// 下拉选择框的选项
const options = ref([])
//获取影像列表
async function fetchImageList() {
    const response = await getImageList()
    options.value = response.data.data.items.map(item => {
        return {
            label: item.image_name,
            value: item.id
        }
    })
}
onMounted(() => {
    fetchImageList()
})
//======
</script>
<template>
    <div class="control-panel">
        <el-card class="control-panel-card">
            <template #header>
                <div class="card-header">
                    <span>操作面板</span>
                </div>
            </template>
            <el-select v-model="value" clearable placeholder="Select" style="width: 240px">
                <el-option v-for="item in options" :key="item.value" :label="item.label" :value="item.value" />
            </el-select>
            <template #footer>
                <el-button type="primary" :icon="Pointer">地物识别</el-button>
            </template>
        </el-card>
    </div>
</template>
<style scoped>
.control-panel {
    position: absolute;
    top: 60px;
    left: 12px;
    z-index: 10;
}

.control-panel-card {
    width: 320px;
}
</style>