<script setup>
import { ref, onMounted } from 'vue'
import Map from 'ol/Map.js';
import OSM from 'ol/source/OSM.js';
import TileLayer from 'ol/layer/Tile.js';
import View from 'ol/View.js';
import { defaults as defaultControls } from 'ol/control';
import MapTools from '@/components/mapTools.vue'
import Table from './components/table.vue'
//初始化页面
const value1 = ref(true)

const leftMapInstance = ref(null)
const rightMapInstance = ref(null)

function initMap() {
    leftMapInstance.value = new Map({
        target: 'leftMap',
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
    rightMapInstance.value = new Map({
        target: 'rightMap',
        controls: defaultControls({
            attribution: false,
            zoom: false,
            rotate: false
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
onMounted(() => {
    initMap()
})

</script>
<template>
    <div class="header">
        <div class="header-control">
            <div class="header-sync">
                <span class="header-label">同步缩放</span>
                <el-switch v-model="value1" inline-prompt />
            </div>
            <h1 class="header-title">对比模式：影像 A vs 影像 B</h1>
            <div class="header-actions">
                <el-button>重置对比</el-button>
                <el-button>交换左右</el-button>
            </div>
        </div>
    </div>
    <div class="main">
        <div class="left">
            <MapTools :map-instance="leftMapInstance" />
            <div id="leftMap"></div>
            <div class="table-panel">
                <div class="table-panel-title">表格A（左图）</div>
                <Table />
            </div>
        </div>
        <el-divider class="map-divider" direction="vertical" />
        <div class="right">
            <MapTools :map-instance="rightMapInstance" />
            <div id="rightMap"></div>
            <div class="table-panel">
                <div class="table-panel-title">表格B（右图）</div>
                <Table />
            </div>
        </div>
    </div>
</template>
<style scoped>
.header {
    display: flex;
    align-items: center;
    padding: 0 16px;
    height: 50px;
    background-color: #1d283a;
}

.header-control {
    display: flex;
    align-items: center;
    justify-content: flex-start;
    position: relative;
    width: 100%;
    gap: 16px;
}

.header-sync {
    display: inline-flex;
    align-items: center;
    gap: 12px;
}

.header-label {
    color: #ffffff;
    font-size: 16px;
    line-height: 1;
}

.header-title {
    position: absolute;
    left: 50%;
    transform: translateX(-50%);
    margin: 0;
    color: #ffffff;
    font-size: 18px;
    font-weight: 600;
    line-height: 1;
    white-space: nowrap;
}

.header-actions {
    margin-left: auto;
    display: inline-flex;
    align-items: center;
    gap: 8px;
}

.main {
    display: flex;
    height: calc(100vh - 50px);
    gap: 0;
}

.left,
.right {
    flex: 1;
    height: 100%;
    position: relative;
}

#leftMap,
#rightMap {
    width: 100%;
    height: 100%;
}

.table-panel {
    position: absolute;
    top: 12px;
    left: 12px;
    z-index: 1000;
    width: 420px;
    max-width: calc(100% - 88px);
    max-height: calc(100% - 24px);
    overflow: auto;
    padding: 12px;
    background: rgba(255, 255, 255, 0.96);
    border-radius: 12px;
    box-shadow: 0 8px 24px rgba(15, 23, 42, 0.16);
}

.table-panel-title {
    margin-bottom: 10px;
    font-size: 24px;
    font-weight: 600;
    line-height: 1;
    color: #1f2937;
    text-align: center;
}

:deep(.map-divider.el-divider--vertical) {
    height: 100%;
    margin: 0;
}
</style>