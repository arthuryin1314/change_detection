<script setup>
import {
	Search,
	UploadFilled,
	MapLocation,
	Coin,
	RefreshLeft
} from '@element-plus/icons-vue'
import { onMounted, ref } from 'vue'
import { ElMessage } from 'element-plus'
import SparkMD5 from 'spark-md5'
import {
	getImageList,
	initImageChunkUpload,
	getImageChunkUploadStatus,
	uploadImageChunk,
	completeImageChunkUpload
} from '@/api/images'
defineOptions({
	name: 'DatabasePage'
})

const CHUNK_SIZE = 10 * 1024 * 1024
const CHUNK_CONCURRENCY = 3
const CHUNK_RETRY = 2

const tableData = ref([])

const cards = [
	{ title: '影像总数', value: '1,284', sub: '+5%', icon: UploadFilled },
	{ title: '覆盖面积 (km²)', value: '4,520', sub: '', icon: MapLocation },
	{ title: '存储占用', value: '2.4 TB', sub: '', icon: Coin },
	{ title: '本月更新', value: '42', sub: '', icon: RefreshLeft }
]
onMounted(async () => {
	await fetchImageList()
})

async function fetchImageList() {
	const res = await getImageList()
	if (Array.isArray(res.data)) {
		tableData.value = res.data
		return
	}
	tableData.value = res.data?.data || []
}
//1.上传影像按钮功能
const isLoading = ref(false)
const formLabelWidth = '88px'
const fileList = ref([])
const tifFileList = ref([])
const requiredFileTypes = ['shp', 'prj', 'dbf']
const tifFileTypes = ['tif', 'tiff']
const form = ref({
	imgName: '',
	imgResolution: '',
	imgDate: '',
	imgSatellite: '',
	imgType: '',
	imgRegionCode: '',
	imgFile: ''
})
const uploadProgress = ref(0)
const uploadProgressText = ref('')
const isSubmitting = ref(false)

function formatDateToYmd(value) {
	if (!value) return ''
	if (typeof value === 'string') {
		return value.slice(0, 10)
	}
	if (value instanceof Date) {
		const year = value.getFullYear()
		const month = String(value.getMonth() + 1).padStart(2, '0')
		const day = String(value.getDate()).padStart(2, '0')
		return `${year}-${month}-${day}`
	}
	return String(value)
}

function getResponseData(res) {
	return res?.data?.data || res?.data || {}
}

async function calculateFileHash(file) {
	const spark = new SparkMD5.ArrayBuffer()
	const total = Math.ceil(file.size / CHUNK_SIZE)
	for (let index = 0; index < total; index++) {
		const start = index * CHUNK_SIZE
		const end = Math.min(start + CHUNK_SIZE, file.size)
		const buffer = await file.slice(start, end).arrayBuffer()
		spark.append(buffer)
	}
	return spark.end()
}

async function uploadChunkWithRetry(formData) {
	let currentRetry = 0
	while (currentRetry <= CHUNK_RETRY) {
		try {
			await uploadImageChunk(formData)
			return
		} catch (error) {
			currentRetry += 1
			if (currentRetry > CHUNK_RETRY) {
				throw error
			}
		}
	}
}

async function runChunkTasks(tasks, concurrency) {
	let currentIndex = 0
	async function worker() {
		while (currentIndex < tasks.length) {
			const taskIndex = currentIndex
			currentIndex += 1
			await tasks[taskIndex]()
		}
	}
	const workers = Array.from({ length: Math.min(concurrency, tasks.length) }, () => worker())
	await Promise.all(workers)
}

function extractUploadedChunkSet(statusData) {
	const uploadedChunks = statusData?.uploaded_chunks || statusData?.uploadedChunkIndexes || []
	if (!Array.isArray(uploadedChunks)) {
		return new Set()
	}
	return new Set(uploadedChunks.map(Number))
}

async function uploadTifByChunk(rawFile) {
	uploadProgressText.value = '计算文件指纹中...'
	const fileHash = await calculateFileHash(rawFile)
	const totalChunks = Math.ceil(rawFile.size / CHUNK_SIZE)

	const initRes = await initImageChunkUpload({
		file_name: rawFile.name,
		file_size: rawFile.size,
		file_hash: fileHash,
		chunk_size: CHUNK_SIZE,
		total_chunks: totalChunks
	})
	const initData = getResponseData(initRes)
	const uploadId = initData.upload_id || initData.uploadId

	if (!uploadId) {
		throw new Error('分片上传初始化失败：缺少 upload_id')
	}

	const statusRes = await getImageChunkUploadStatus({
		upload_id: uploadId,
		file_hash: fileHash
	})
	const uploadedSet = extractUploadedChunkSet(getResponseData(statusRes))
	let uploadedCount = uploadedSet.size
	uploadProgress.value = Math.round((uploadedCount / totalChunks) * 100)

	const pendingChunkIndexes = []
	for (let index = 0; index < totalChunks; index++) {
		if (!uploadedSet.has(index)) {
			pendingChunkIndexes.push(index)
		}
	}

	uploadProgressText.value = `分片上传中（${uploadedCount}/${totalChunks}）`
	const tasks = pendingChunkIndexes.map(chunkIndex => async () => {
		const start = chunkIndex * CHUNK_SIZE
		const end = Math.min(start + CHUNK_SIZE, rawFile.size)
		const chunkFile = rawFile.slice(start, end)
		const chunkFormData = new FormData()
		chunkFormData.append('upload_id', String(uploadId))
		chunkFormData.append('file_hash', fileHash)
		chunkFormData.append('file_name', rawFile.name)
		chunkFormData.append('chunk_index', String(chunkIndex))
		chunkFormData.append('total_chunks', String(totalChunks))
		chunkFormData.append('chunk_size', String(CHUNK_SIZE))
		chunkFormData.append('chunk', chunkFile)

		await uploadChunkWithRetry(chunkFormData)
		uploadedCount += 1
		uploadProgress.value = Math.round((uploadedCount / totalChunks) * 100)
		uploadProgressText.value = `分片上传中（${uploadedCount}/${totalChunks}）`
	})

	if (tasks.length) {
		await runChunkTasks(tasks, CHUNK_CONCURRENCY)
	}

	uploadProgressText.value = '合并文件中...'
	const completeFormData = new FormData()
	completeFormData.append('upload_id', String(uploadId))
	completeFormData.append('file_hash', fileHash)
	completeFormData.append('file_name', rawFile.name)
	completeFormData.append('total_chunks', String(totalChunks))
	completeFormData.append('image_name', form.value.imgName)
	completeFormData.append('resolution', form.value.imgResolution)
	completeFormData.append('capture_date', formatDateToYmd(form.value.imgDate))
	completeFormData.append('satellite', form.value.imgSatellite || '')
	completeFormData.append('type', form.value.imgType || '')
	completeFormData.append('region_code', form.value.imgRegionCode || '')
	fileList.value.forEach(file => {
		if (file.raw) {
			completeFormData.append('shp_files', file.raw)
		}
	})

	await completeImageChunkUpload(completeFormData)
	uploadProgress.value = 100
	uploadProgressText.value = '上传完成'
}

async function btnOk() {
	if (isSubmitting.value) {
		return
	}
	if (!form.value.imgName || !form.value.imgResolution || !form.value.imgDate) {
		ElMessage.warning('请先填写影像名称、分辨率和拍摄日期')
		return
	}
	if (!fileList.value.length) {
		ElMessage.warning('请至少选择一个边界文件')
		return
	}
	if (!tifFileList.value.length) {
		ElMessage.warning('请上传遥感影像文件（.tif）')
		return
	}
	if (tifFileList.value.length !== 1) {
		ElMessage.warning('遥感影像仅支持上传 1 个 .tif 文件')
		return
	}
	if (fileList.value.length !== 3) {
		ElMessage.warning('请上传且仅上传 3 个文件：.shp、.prj、.dbf')
		return
	}

	const uploadedTypes = fileList.value.map(file => getFileExt(file.name))
	const hasAllRequiredTypes = requiredFileTypes.every(type => uploadedTypes.includes(type))
	if (!hasAllRequiredTypes) {
		ElMessage.warning('文件类型不完整，必须包含 .shp、.prj、.dbf')
		return
	}

	const tifRawFile = tifFileList.value[0]?.raw
	if (!tifRawFile) {
		ElMessage.warning('未读取到遥感影像文件，请重新选择')
		return
	}

	isSubmitting.value = true
	try {
		uploadProgress.value = 0
		uploadProgressText.value = '准备上传...'
		await uploadTifByChunk(tifRawFile)
		await fetchImageList()
		ElMessage.success('影像上传成功')
		btnCancle()
	} catch (error) {
		console.error(error)
		ElMessage.error(error?.message || '上传失败，请稍后重试')
	} finally {
		isSubmitting.value = false
	}
}
//2取消按钮
const imgForm = ref(null)
function btnCancle() {
	imgForm.value?.resetFields()
	fileList.value = []
	tifFileList.value = []
	uploadProgress.value = 0
	uploadProgressText.value = ''
	isLoading.value = false
}

function handlePreview(file) {
	console.log('预览文件:', file.name)
}

function handleRemove(file) {
	ElMessage.info(`已移除 ${file.name}`)
}

function beforeRemove() {
	return true
}

function handleExceed() {
	ElMessage.warning('最多上传 3 个文件')
}

function getFileExt(fileName = '') {
	const ext = fileName.split('.').pop()
	return ext ? ext.toLowerCase() : ''
}

function beforeUpload(rawFile) {
	const currentType = getFileExt(rawFile.name)
	if (!requiredFileTypes.includes(currentType)) {
		ElMessage.warning('仅支持上传 .shp、.prj、.dbf 文件')
		return false
	}

	const currentTypes = fileList.value.map(file => getFileExt(file.name))
	if (currentTypes.includes(currentType)) {
		ElMessage.warning(`已存在 .${currentType} 文件，每种类型仅允许 1 个`)
		return false
	}

	return true
}

function beforeUploadTif(rawFile) {
	const currentType = getFileExt(rawFile.name)
	if (!tifFileTypes.includes(currentType)) {
		ElMessage.warning('遥感影像仅支持 .tif 或 .tiff 文件')
		return false
	}
	if (tifFileList.value.length >= 1) {
		ElMessage.warning('遥感影像仅允许上传 1 个文件')
		return false
	}
	return true
}

function handleTifExceed() {
	ElMessage.warning('遥感影像仅允许上传 1 个文件')
}

</script>

<template>
	<div class="database-page">
		<el-card class="toolbar-card" shadow="never">
			<div class="toolbar-row">
				<el-input class="search-input" :prefix-icon="Search" placeholder="搜索影像名称、区域或时间..." />
				<div class="toolbar-actions">
					<el-button type="primary" :icon="UploadFilled" @click="isLoading = true">上传影像</el-button>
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
				<el-table-column prop="image_name" label="影像名称" align="center" />
				<el-table-column prop="resolution" label="分辨率" align="center" >
					<template #default={row}>
						{{row.resolution}} m
					</template>
				</el-table-column>
				<el-table-column prop="capture_date" label="拍摄日期" align="center" />
				<el-table-column prop="satellite" label="卫星名称" align="center" />
				<el-table-column prop="image_type" label="影像类型" align="center" />
				<el-table-column prop="region_code" label="区域代码" align="center" />
				<el-table-column prop="img_path" label="影像文件" align="center" >
					<template #default={row}>
						{{row.img_path.split('\\')[2]}}
					</template>
				</el-table-column>
				<el-table-column prop="shp_path" label="边界文件" align="center" >
					<template #default={row}>
						{{row.shp_path.split('\\')[3]}}
					</template>
				</el-table-column>
				<el-table-column label="操作" align="center">
					<template #default>
						<el-button size="small">
							编辑
						</el-button>
						<el-button size="small">
							显示范围
						</el-button>
						<el-button size="small" type="danger">
							删除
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
				<el-date-picker v-model="form.imgDate" type="date" placeholder="请选择日期" />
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
			<el-form-item label="遥感影像" :label-width="formLabelWidth" class="upload-item">
				<el-upload v-model:file-list="tifFileList" class="upload-demo" action="#" :auto-upload="false"
					accept=".tif,.tiff" :before-upload="beforeUploadTif" :on-preview="handlePreview"
					:on-remove="handleRemove" :before-remove="beforeRemove" :limit="1" :on-exceed="handleTifExceed">
					<el-button type="primary">上传遥感影像(.tif)</el-button>
				</el-upload>
				<div style="font-size: 12px; color: #909399; margin-top: 6px;">
					请上传 1 个遥感影像文件：.tif 或 .tiff
				</div>
			</el-form-item>
			<el-form-item label="边界文件" :label-width="formLabelWidth" class="upload-item">
				<el-upload v-model:file-list="fileList" class="upload-demo" action="#" :auto-upload="false" multiple
					accept=".shp,.prj,.dbf" :before-upload="beforeUpload" :on-preview="handlePreview"
					:on-remove="handleRemove" :before-remove="beforeRemove" :limit="3" :on-exceed="handleExceed">
					<el-button type="primary">点击上传文件</el-button>
				</el-upload>
				<div style="font-size: 12px; color: #909399; margin-top: 6px;">
					请上传 3 个文件：.shp、.prj、.dbf（每种 1 个）
				</div>
			</el-form-item>
			<el-form-item label="上传进度" :label-width="formLabelWidth">
				<el-progress :percentage="uploadProgress" />
				<div style="font-size: 12px; color: #909399; margin-top: 6px;">
					{{ uploadProgressText || '尚未开始上传' }}
				</div>
			</el-form-item>
		</el-form>
		<template #footer>
			<div class="dialog-footer">
				<el-button type="primary" :loading="isSubmitting" @click="btnOk">
					确认
				</el-button>
				<el-button :disabled="isSubmitting" @click="btnCancle">取消</el-button>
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
