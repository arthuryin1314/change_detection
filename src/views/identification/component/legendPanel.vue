<script setup>
import { computed, ref, watch } from 'vue'
//====静态页面搭建
const legendItems = ref([
    { value: 'building', color: '#c62828', label: '房屋建筑' },
    { value: 'soil', color: '#e69500', label: '堆土' },
    { value: 'water', color: '#1565c0', label: '水系' },
    { value: 'planting', color: '#f6ad55', label: '种植土地' },
    { value: 'forest', color: '#2e7d32', label: '林地' },
    { value: 'road', color: '#6b7280', label: '道路' },
    { value: 'structure', color: '#9c27b0', label: '构筑物' },
])

const allLegendValues = computed(() => legendItems.value.map(item => item.value))
const checkAll = ref(true)
const isIndeterminate = ref(false)
const checkedLegends = ref([...allLegendValues.value])

function handleCheckAllChange(val) {
    checkedLegends.value = val ? [...allLegendValues.value] : []
    isIndeterminate.value = false
}

watch(checkedLegends, (val) => {
    const checkedCount = val.length
    const totalCount = allLegendValues.value.length
    checkAll.value = checkedCount === totalCount
    isIndeterminate.value = checkedCount > 0 && checkedCount < totalCount
})
</script>
<template>
    <div class="legend-panel">
        <el-card class="legend-panel-card">
            <template #header>
                <div class="card-header">
                    <span>地物图例窗</span>
                </div>
            </template>
            <el-checkbox v-model="checkAll" :indeterminate="isIndeterminate" @change="handleCheckAllChange">全选</el-checkbox>
            <el-checkbox-group v-model="checkedLegends" class="legend-list">
                <div v-for="item in legendItems" :key="item.value" class="legend-item">
                    <div class="legend-content">
                        <span class="legend-color" :style="{ backgroundColor: item.color }"></span>
                        <span class="legend-label">{{ item.label }}</span>
                    </div>
                    <el-checkbox :value="item.value" />
                </div>
            </el-checkbox-group>
        </el-card>
    </div>
</template>
<style scoped>
.legend-panel {
    position: absolute;
    top: 60px;
    right: 12px;
    z-index: 10;
}

.legend-panel-card {
    width: 300px;
}

.legend-list {
    display: flex;
    flex-direction: column;
    gap: 10px;
}

.legend-item {
    display: flex;
    align-items: center;
    justify-content: space-between;
}

.legend-content {
    display: flex;
    align-items: center;
    gap: 12px;
}

.legend-color {
    width: 14px;
    height: 14px;
    border-radius: 2px;
    flex-shrink: 0;
}

.legend-label {
    font-size: 15px;
    color: #374151;
}
</style>