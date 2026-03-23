<script setup>
import { ref, onMounted, onBeforeUnmount } from 'vue'
import Map from 'ol/Map.js';
import OSM from 'ol/source/OSM.js';
import TileLayer from 'ol/layer/Tile.js';
import View from 'ol/View.js';
import { defaults as defaultControls } from 'ol/control';
import mapTools from '@/components/mapTools.vue';
//初始化页面
const map = ref(null)
const isDrawerShow = ref(false)
const drawerDirection = 'ltr'
function initMap() {
    if (map.value) {
        return
    }

    map.value = new Map({
        target: 'map',
        controls: defaultControls({
            attribution: false, // 关闭版权控件
            zoom: false,      // 如果你也想自定义缩放按钮，这里也关掉
            rotate: false     // 关闭旋转控件
        }),
        layers: [
            new TileLayer({
                source: new OSM(),
            }),
        ],
        view: new View({
            center: [0, 0],
            zoom: 2,
        }),
    });
}

function destroyMap() {
    if (!map.value) {
        return
    }

    map.value.setTarget(null)
    map.value = null
}

onMounted(() => {
    initMap()
})

onBeforeUnmount(() => {
    destroyMap()
})
</script>
<template>
    <div class="map-wrap">
        <div class="header">
            <el-button type="primary" @click="isDrawerShow = true">模型参数</el-button>
            <el-button type="primary">导出结果</el-button>
        </div>
        <div id="map"></div>
        <mapTools :mapInstance="map" :initialCenter="[0, 0]" :initialZoom="2" />
        <el-drawer
            v-model="isDrawerShow"
            title="模型参数"
            :direction="drawerDirection"
            :append-to-body="false"
            :modal="false"
            class="identification-drawer"
        >
            <span>Hi, there!</span>
        </el-drawer>
    </div>
</template>
<style scoped>
.map-wrap {
    position: relative;
    width: 100%;
    height: calc(100vh - 50px);
}

#map {
    width: 100%;
    height: calc(100% - 50px);
}

.header {
    display: flex;
    align-items: center;
    padding: 0 16px;
    height: 50px;
    background-color: #1d283a;
}

.map-wrap :deep(.maptools) {
    top: 60px;
    right: 10px;
}

.map-wrap :deep(.el-drawer__container) {
    position: absolute;
    inset: 0;
    height: 100%;
}

.map-wrap :deep(.el-drawer) {
    height: 100%;
}
</style>