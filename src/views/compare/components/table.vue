<script setup>
import { ref, onMounted } from 'vue'
import { getImageList } from '@/api/images';
defineOptions({
    name: 'CompareTable',
})
//加载数据
const tableData = ref([])
const total = ref(0)
const isLoading = ref(false)
const pagination = ref({
    page: 1,
    pageSize: 4,
})

async function fetchImageList(params = pagination.value) {
    isLoading.value = true
    try {
        const res = await getImageList(params)
        const items = res.data.data.items
        const list = Array.isArray(items) ? items : []
        const currentTotal = Number(res.data.data.total ?? list.length)

        tableData.value = list
        total.value = Number.isNaN(currentTotal) ? list.length : currentTotal
    } finally {
        isLoading.value = false
    }
}

async function handlePageChange(page) {
    pagination.value.page = page
    await fetchImageList()
}
onMounted(async () => {
    await fetchImageList()
})
</script>
<template>
    <div>
        <el-table v-loading="isLoading" :data="tableData" row-key="id" style="width: 100%">
            <el-table-column type="selection" width="55" />
            <el-table-column label="影像名称" width="120">
                <template #default="{row}">{{ row.image_name }}</template>
            </el-table-column>
            <el-table-column property="name" label="拍摄日期" width="120" >
                <template #default="{row}">{{ row.capture_date }}</template>
            </el-table-column>
            <el-table-column property="address" label="分辨率" >
                <template #default="{row}">{{ row.resolution }}</template>
            </el-table-column>
            <el-table-column property="address" label="区域代码">
                <template #default="{row}">{{ row.region_code }}</template>
            </el-table-column>
        </el-table>
        <div class="pagination-wrap">
            <el-pagination
                size="small"
                background
                layout="prev, pager, next"
                :total="total"
                :current-page="pagination.page"
                :page-size="pagination.pageSize"
                @current-change="handlePageChange"
            />
        </div>
    </div>
</template>
<style scoped>
.pagination-wrap {
    display: flex;
    justify-content: flex-end;
    margin-top: 12px;
}
</style>