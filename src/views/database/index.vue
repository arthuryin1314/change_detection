<script setup>
import {
	Search,
	UploadFilled,
	MapLocation,
	Coin,
	RefreshLeft
} from '@element-plus/icons-vue'
import { ref } from 'vue'

defineOptions({
	name: 'DatabasePage'
})

const tableData = [
	{
		name: 'NT_Sentinel_202305_01',
		resolution: '1m',
		date: '2023年05月12日',
		shp: 'Boundary_A12.shp'
	},
	{
		name: 'NT_GF2_202304_Q2',
		resolution: '0.8m',
		date: '2023年04月28日',
		shp: 'Boundary_A06.shp'
	},
	{
		name: 'NT_Landsat8_202309_V1',
		resolution: '15m',
		date: '2023年09月15日',
		shp: 'Boundary_B03.shp'
	},
	{
		name: 'NT_Haimen_202310_S2',
		resolution: '1m',
		date: '2023年10月05日',
		shp: 'Boundary_C08.shp'
	}
]

const cards = [
	{ title: '影像总数', value: '1,284', sub: '+5%', icon: UploadFilled },
	{ title: '覆盖面积 (km²)', value: '4,520', sub: '', icon: MapLocation },
	{ title: '存储占用', value: '2.4 TB', sub: '', icon: Coin },
	{ title: '本月更新', value: '42', sub: '', icon: RefreshLeft }
]
//1上传影像按钮功能
const isLoading = ref(false)
const formLabelWidth = '88px'
const fileList = ref([])
const form = ref({
	imgName: '',
	imgResolution: '',
	imgDate: '',
	imgSatellite: '',
	imgType: '',
	imgRegionCode: '',
	imgFile: ''
})
function handleUpload() {
	isLoading.value = true
}
//2取消按钮
const imgForm = ref(null)
function btnCancle(){
	imgForm.value.resetFields()
	isLoading.value=false
}

</script>

<template>
	<div class="database-page">
		<el-card class="toolbar-card" shadow="never">
			<div class="toolbar-row">
				<el-input class="search-input" :prefix-icon="Search" placeholder="搜索影像名称、区域或时间..." />
				<div class="toolbar-actions">
					<el-button type="primary" :icon="UploadFilled" @click="handleUpload">上传影像</el-button>
				</div>
			</div>
		</el-card>

		<div class="stats-grid">
			<el-card v-for="item in cards" :key="item.title" shadow="hover" class="stat-card">
				<div class="stat-content">
					<el-icon class="stat-icon">
						<component :is="item.icon" />
					</el-icon>
					<div>
						<div class="stat-title">{{ item.title }}</div>
						<div class="stat-value">{{ item.value }} <span class="stat-sub">{{ item.sub }}</span></div>
					</div>
				</div>
			</el-card>
		</div>

		<el-card shadow="never" class="table-card">
			<template #header>
				<div class="table-header">
					<span class="table-title">影像资产列表</span>
					<el-tag type="info">共 1,284 条数据</el-tag>
				</div>
			</template>
			<el-table :data="tableData" class="asset-table" table-layout="fixed" style="width: 100%">
				<el-table-column prop="name" label="影像名称" align="center">
					<template #default="scope">
						<el-tag type="success" size="mini" style="margin-left: 8px;">已审核</el-tag>
						<span>{{ scope.row.name }}</span>
					</template>
				</el-table-column>
				<el-table-column prop="resolution" label="分辨率" align="center" />
				<el-table-column prop="date" label="拍摄日期" align="center" />
				<el-table-column prop="imgSatellite" label="卫星名称" align="center" />
				<el-table-column prop="imgType" label="影影像类型" align="center" />
				<el-table-column prop="imgRegionCode" label="区域代码" align="center" />
				<el-table-column prop="shp" label="边界文件" align="center" />
				<el-table-column label="操作" align="center">
					<template #default>
						<el-button size="small">
							编辑
						</el-button>
						<el-button size="small">
							显示范围
						</el-button>
					</template>
				</el-table-column>
			</el-table>
			<div class="pagination-wrap">
				<el-pagination background layout="prev, pager, next" :total="1000" />
			</div>
		</el-card>
	</div>
	<el-dialog v-model="isLoading" title="上传影像" width="560" align-center class="upload-dialog">
		<el-form :model="form" class="upload-form" ref="imgForm">
			<el-form-item label="影像名称" :label-width="formLabelWidth" prop="imgName">
				<el-input v-model="form.imgName" autocomplete="off" />
			</el-form-item>
			<el-form-item label="影像分辨率" :label-width="formLabelWidth" prop="imgResolution">
				<el-input v-model="form.imgResolution" autocomplete="off" />
			</el-form-item>
			<el-form-item label="拍摄日期" :label-width="formLabelWidth" prop="imgDate">
				<el-date-picker v-model="form.imgDate" type="date" placeholder="请选择日期" :size="size" />
			</el-form-item>
			<el-form-item label="卫星名称" :label-width="formLabelWidth" prop="imgSatellite">
				<el-input v-model="form.imgSatellite" autocomplete="off" />
			</el-form-item>
			<el-form-item label="影像类型" :label-width="formLabelWidth" prop="imgType">
				<el-input v-model="form.imgType" autocomplete="off" />
			</el-form-item>
			<el-form-item label="区域代码" :label-width="formLabelWidth" prop="imgRegionCode">
				<el-input v-model="form.imgRegionCode" autocomplete="off" />
			</el-form-item>
			<el-form-item label="边界文件" :label-width="formLabelWidth" class="upload-item">
				<el-upload v-model:file-list="fileList" class="upload-demo"
					action="https://run.mocky.io/v3/9d059bf9-4660-45f2-925d-ce80ad6c4d15" multiple
					:on-preview="handlePreview" :on-remove="handleRemove" :before-remove="beforeRemove" :limit="3"
					:on-exceed="handleExceed">
					<el-button type="primary">点击上传文件</el-button>
				</el-upload>
			</el-form-item>
		</el-form>
		<template #footer>
			<div class="dialog-footer">
				<el-button type="primary" @click="isLoading = false">
					Confirm
				</el-button>
				<el-button @click="btnCancle">Cancel</el-button>
			</div>
		</template>
	</el-dialog>
</template>

<style scoped>
.database-page {
	display: flex;
	flex-direction: column;
	gap: 14px;
}

.toolbar-card,
.table-card {
	border-radius: 10px;
}

.toolbar-row {
	display: flex;
	gap: 12px;
	align-items: center;
}

.search-input {
	max-width: 520px;
}

.toolbar-actions {
	margin-left: auto;
}

.stats-grid {
	display: grid;
	grid-template-columns: repeat(4, minmax(0, 1fr));
	gap: 14px;
}

.stat-card {
	border-radius: 10px;
}

.stat-content {
	display: flex;
	align-items: center;
	gap: 12px;
}

.stat-icon {
	width: 38px;
	height: 38px;
	border-radius: 8px;
	display: flex;
	justify-content: center;
	align-items: center;
	background: #ecf5ff;
	color: #409eff;
}

.stat-title {
	font-size: 13px;
	color: #8595ab;
}

.stat-value {
	font-size: 30px;
	font-weight: 700;
	color: #1d2c43;
}

.stat-sub {
	font-size: 14px;
	color: #5bbf7a;
}

.table-header {
	display: flex;
	justify-content: space-between;
	align-items: center;
}

.table-title {
	font-size: 22px;
	color: #1f2f46;
	font-weight: 700;
}

.pagination-wrap {
	display: flex;
	justify-content: flex-end;
	margin-top: 14px;
}

.upload-form {
	padding-top: 4px;
}

.upload-form :deep(.el-form-item) {
	margin-bottom: 18px;
}

.upload-item {
	margin-bottom: 8px;
}

.upload-item :deep(.el-upload) {
	width: 100%;
}

.upload-item :deep(.el-upload-list) {
	margin-top: 10px;
}

.dialog-footer {
	display: flex;
	justify-content: flex-end;
	gap: 10px;
}

.upload-dialog :deep(.el-dialog__body) {
	padding-top: 12px;
	padding-bottom: 10px;
}
</style>
