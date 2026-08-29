<script setup lang="ts">
import {
  Search,
  UploadFilled,
} from '@element-plus/icons-vue'
import { onMounted, onBeforeUnmount, ref, shallowRef, computed, nextTick } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import type { FormInstance, UploadFile, UploadRawFile, UploadUserFile } from 'element-plus'
import type { AxiosResponse } from 'axios'
import SparkMD5 from 'spark-md5'
import {
  getImageList,
  initImageChunkUpload,
  getImageChunkUploadStatus,
  uploadImageChunk,
  completeImageChunkUpload,
  getImageDetails,
  updateImage,
  deleteImage,
  getImageByName
} from '@/api/images'
import 'ol/ol.css'; // 务必引入样式文件
import Map from 'ol/Map';
import View from 'ol/View';
import TileLayer from 'ol/layer/Tile';
import TileWMS from 'ol/source/TileWMS';
import { fromLonLat, transformExtent } from 'ol/proj'
import { defaults as defaultControls } from 'ol/control'
import mapTools from '@/components/mapTools.vue'
import { XYZ } from 'ol/source'
import type { Coordinate } from 'ol/coordinate'
import type { ApiResponse, PaginationParams } from '@/types/common'
import type { ImageRecord } from '@/types/image'

interface CompatibleImagePage {
  items?: ImageRecord[]
  list?: ImageRecord[]
  total?: number | string
}

interface CompatibleImageEnvelope {
  data?: ImageRecord[] | CompatibleImagePage
  total?: number | string
}

defineOptions({
  name: 'DatabasePage'
})

const tiandituKey = import.meta.env.VITE_TIANDITU_KEY || ''
const CHUNK_SIZE = 10 * 1024 * 1024
const CHUNK_CONCURRENCY = 3
const CHUNK_RETRY = 2
const tableData = ref<ImageRecord[]>([])
const totalCount = ref(0)
const imageNumber = computed(() => totalCount.value)
onMounted(async () => {
  await fetchImageList()

})
const pageForm = ref<Required<PaginationParams>>({
  page:1,
  pageSize:10
})
/**
 * 获取影像列表，兼容后端多种响应结构（裸数组 / data / data.items / data.list）
 * @param {object} [params] - 分页参数，默认使用 pageForm
 */
async function fetchImageList(params: PaginationParams = pageForm.value): Promise<void> {
  const res = await getImageList(params)
  const responseData = res.data as unknown as CompatibleImageEnvelope | ImageRecord[]
  if (Array.isArray(responseData)) {
    tableData.value = responseData
    totalCount.value = responseData.length
    return
  }

  const payload = responseData.data
  if (Array.isArray(payload)) {
    tableData.value = payload
    totalCount.value = Number(responseData.total ?? payload.length)
    return
  }

  if (Array.isArray(payload?.items)) {
    tableData.value = payload.items
    totalCount.value = Number(payload.total ?? payload.items.length)
    return
  }

  if (Array.isArray(payload?.list)) {
    tableData.value = payload.list
    totalCount.value = Number(payload.total ?? responseData.total ?? payload.list.length)
    return
  }

  tableData.value = []
  totalCount.value = 0
}
//1.上传影像按钮功能
const isUploading = ref(false)
const isDialogVisible = ref(false)
const formLabelWidth = '88px'
const fileList = ref<UploadUserFile[]>([])
const tifFileList = ref<UploadUserFile[]>([])
const requiredFileTypes = ['shp', 'prj', 'dbf']
const tifFileTypes = ['tif', 'tiff']
const form = ref<{
  imgName: string
  imgResolution: string | number
  imgDate: string | Date
  imgSatellite: string
  imgType: string
  imgRegionCode: string
  imgFile: string
}>({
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

/**
 * 打开上传弹窗，重置所有表单和文件列表
 */
function uploadFile() {
  isEditing.value = false
  isUploading.value = true
  isDialogVisible.value = true
  imgForm.value?.resetFields()
  fileList.value = []
  tifFileList.value = []
  uploadProgress.value = 0
  uploadProgressText.value = ''
}

/**
 * 从文件路径中提取文件名
 * @param {string} path - 文件路径
 * @returns {string}
 */
function getFileNameFromPath(path: string | null | undefined = ''): string {
  if (!path) return ''
  const segments = String(path).split(/[/\\]/)
  return segments[segments.length - 1] || ''
}

/**
 * 将已上传文件路径转换为 el-upload 可识别的 file-list 条目
 * @param {string} path - 服务器文件路径
 * @param {string} uidPrefix - uid 前缀，用于区分 tif / shp
 * @param {number} [index] - 同类文件的序号
 * @returns {{name, url, status, uid} | null}
 */
function createUploadedFileItem(
  path: string | null | undefined,
  uidPrefix: 'tif' | 'shp',
  index = 0
): UploadUserFile | null {
  if (!path) return null
  return {
    name: getFileNameFromPath(path),
    url: path,
    status: 'success',
    uid: Date.now() + index + (uidPrefix === 'tif' ? 0 : 10)
  }
}

/**
 * 用影像详情填充表单字段
 * @param {object} detail - 影像详情对象
 */
function fillFormByImageDetail(detail: Partial<ImageRecord> & { type?: string }): void {
  form.value.imgName = detail?.image_name || ''
  form.value.imgResolution = detail?.resolution || ''
  form.value.imgDate = detail?.capture_date || ''
  form.value.imgSatellite = detail?.satellite || ''
  form.value.imgType = detail?.image_type || detail?.type || ''
  form.value.imgRegionCode = detail?.region_code || ''
}

/**
 * 用影像详情填充 tif / shp 文件列表（编辑时回显已上传文件）
 * @param {object} detail - 影像详情对象
 */
function fillFileListByImageDetail(detail: Partial<ImageRecord>): void {
  const tifItem = createUploadedFileItem(detail?.img_path, 'tif', 0)
  tifFileList.value = tifItem ? [tifItem] : []

  const shpPaths = [detail?.shp_path, detail?.dbf_path, detail?.prj_path]
  fileList.value = shpPaths
    .map((path, index) => createUploadedFileItem(path, 'shp', index))
    .filter((file): file is UploadUserFile => file !== null)
}

/**
 * 将日期值统一格式化为 YYYY-MM-DD 字符串
 * @param {string|Date} value
 * @returns {string}
 */
function formatDateToYmd(value: string | Date | null | undefined): string {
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

/**
 * 兼容后端多种响应结构，统一取出 data 载荷
 * @param {object} res - axios 响应对象
 * @returns {object}
 */
function getResponseData<T extends object>(res: AxiosResponse<ApiResponse<T> | T>): T {
  const data = res.data
  if ('data' in data) {
    return data.data || data as unknown as T
  }
  return data
}

/**
 * 逐分片计算文件 MD5，用于秒传校验和断点续传
 * @param {File} file
 * @returns {Promise<string>} MD5 hex 字符串
 */
async function calculateFileHash(file: File): Promise<string> {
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

/**
 * 带重试的单片上传，失败后最多重试 CHUNK_RETRY 次
 * @param {FormData} formData - 包含分片数据和元信息的表单
 */
async function uploadChunkWithRetry(formData: FormData): Promise<void> {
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

/**
 * 并发执行任务队列，控制最大并发数
 * @param {Array<() => Promise>} tasks - 任务函数数组
 * @param {number} concurrency - 最大并发数
 */
async function runChunkTasks(tasks: Array<() => Promise<void>>, concurrency: number): Promise<void> {
  let currentIndex = 0
  async function worker(): Promise<void> {
    while (currentIndex < tasks.length) {
      const taskIndex = currentIndex
      currentIndex += 1
      await tasks[taskIndex]()
    }
  }
  const workers = Array.from({ length: Math.min(concurrency, tasks.length) }, () => worker())
  await Promise.all(workers)
}

/**
 * 从上传状态响应中提取已上传的分片序号集合
 * @param {object} statusData - getImageChunkUploadStatus 返回的 data
 * @returns {Set<number>}
 */
function extractUploadedChunkSet(
  statusData: { uploaded_chunks?: number[]; uploadedChunkIndexes?: number[] }
): Set<number> {
  const uploadedChunks = statusData?.uploaded_chunks || statusData?.uploadedChunkIndexes || []
  if (!Array.isArray(uploadedChunks)) {
    return new Set()
  }
  return new Set(uploadedChunks.map(Number))
}

/**
 * 分片上传 tif 文件主流程：计算 hash → 初始化 → 查询断点 → 并发上传剩余分片 → 合并
 * @param {File} rawFile - 用户选择的原始 File 对象
 */
async function uploadTifByChunk(rawFile: File): Promise<void> {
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
  const initData: { upload_id?: string; uploadId?: string } = getResponseData(initRes)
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

  const pendingChunkIndexes: number[] = []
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
  completeFormData.append('resolution', String(form.value.imgResolution))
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

/**
 * 构建编辑影像时提交的 FormData，包含基本信息和可选的新文件
 * @returns {FormData}
 */
function buildEditFormData(): FormData {
  const editFormData = new FormData()
  editFormData.append('image_name', form.value.imgName)
  editFormData.append('resolution', String(form.value.imgResolution))
  editFormData.append('capture_date', formatDateToYmd(form.value.imgDate))
  editFormData.append('satellite', form.value.imgSatellite || '')
  editFormData.append('image_type', form.value.imgType || '')
  editFormData.append('type', form.value.imgType || '')
  editFormData.append('region_code', form.value.imgRegionCode || '')

  const tifRawFile = tifFileList.value[0]?.raw
  if (tifRawFile) {
    editFormData.append('image_file', tifRawFile)
  }

  fileList.value.forEach(file => {
    if (file?.raw) {
      editFormData.append('shp_files', file.raw)
    }
  })

  return editFormData
}

/**
 * 弹窗确认按钮：校验表单后根据当前模式（上传/编辑）执行对应操作
 * 使用 isSubmitting 防止重复提交
 */
async function btnOk(): Promise<void> {
  if (isSubmitting.value) {
    return
  }
  if (!form.value.imgName || !form.value.imgResolution || !form.value.imgDate) {
    ElMessage.warning('请先填写影像名称、分辨率和拍摄日期')
    return
  }

  if (!isUploading.value && !isEditing.value) {
    ElMessage.warning('当前操作状态异常，请关闭弹窗后重试')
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

  isSubmitting.value = true
  try {
    if (isUploading.value) {
      const tifRawFile = tifFileList.value[0]?.raw
      if (!tifRawFile) {
        ElMessage.warning('未读取到遥感影像文件，请重新选择')
        return
      }

      uploadProgress.value = 0
      uploadProgressText.value = '准备上传...'
      await uploadTifByChunk(tifRawFile)
      await fetchImageList()
      ElMessage.success('影像上传成功')
    } else if (isEditing.value) {
      if (!imageId.value) {
        ElMessage.warning('缺少影像ID，无法编辑')
        return
      }

      const editFormData = buildEditFormData()
      await updateImage(imageId.value, editFormData)
      await fetchImageList()
      ElMessage.success('影像编辑成功')
    }

    btnCancle()
  } catch (error: unknown) {
    console.error(error)
    ElMessage.error(error instanceof Error ? error.message : '操作失败，请稍后重试')
  } finally {
    isSubmitting.value = false
  }
}
//2取消按钮
const imgForm = ref<FormInstance | null>(null)
function btnCancle(): void {
  imgForm.value?.resetFields()
  fileList.value = []
  tifFileList.value = []
  uploadProgress.value = 0
  uploadProgressText.value = ''
  isEditing.value = false
  isUploading.value = false
  isDialogVisible.value = false
}

function handlePreview(file: UploadFile): void {
  console.log('预览文件:', file.name)
}

function handleRemove(file: UploadFile): void {
  ElMessage.info(`已移除 ${file.name}`)
}

function beforeRemove(): boolean {
  return true
}

function handleExceed(): void {
  ElMessage.warning('最多上传 3 个文件')
}

function getFileExt(fileName = ''): string {
  const ext = fileName.split('.').pop()
  return ext ? ext.toLowerCase() : ''
}

/**
 * shp 文件上传前校验：类型必须为 shp/prj/dbf，且每种类型只允许 1 个
 * @param {File} rawFile
 * @returns {boolean}
 */
function beforeUpload(rawFile: UploadRawFile): boolean {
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

/**
 * tif 文件上传前校验：类型必须为 tif/tiff，且只允许上传 1 个
 * @param {File} rawFile
 * @returns {boolean}
 */
function beforeUploadTif(rawFile: UploadRawFile): boolean {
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

function handleTifExceed(): void {
  ElMessage.warning('遥感影像仅允许上传 1 个文件')
}
//编辑功能
const isEditing = ref(false)
const dialogTitle = computed(() => {
  if (isUploading.value) {
    return '上传影像'
  } else if (isEditing.value) {
    return '编辑影像'
  } else {
    return ''
  }
})
const imageId = ref<number | null>(null)
/**
 * 打开编辑弹窗，拉取影像详情并回填表单和文件列表
 * @param {object} row - 表格当前行数据
 */
async function editImage(row: ImageRecord): Promise<void> {
  isEditing.value = true
  isDialogVisible.value = true
  isUploading.value = false
  imageId.value = row.id
  try {
    const detailRes = await getImageDetails(imageId.value)
    const detailData = getResponseData(detailRes)
    const detail = {
      ...row,
      ...detailData
    }
    fillFormByImageDetail(detail)
    fillFileListByImageDetail(detail)
    uploadProgress.value = 0
    uploadProgressText.value = ''
  } catch (error) {
    console.error(error)
    fillFormByImageDetail(row)
    fillFileListByImageDetail(row)
    ElMessage.warning('影像详情获取失败')
  }
}
/**
 * 删除影像，二次确认后调接口并刷新列表
 * @param {object} row - 表格当前行数据
 */
function deleteImg(row: ImageRecord): void {
  ElMessageBox.confirm(`确定要删除影像 "${row.image_name}" 吗？`, '确认删除操作', {
    type: 'warning',
    confirmButtonText: '确认删除',
    cancelButtonText: '取消操作',
  }).then(async () => {
    try {
      await deleteImage(row.id)
      await fetchImageList()
      ElMessage.success('影像删除成功')
    } catch (error) {
      console.error(error)
      ElMessage.error('影像删除失败，请稍后重试')
    }
  })
}
//搜索功能
const searchQuery = ref('')
let searchTimer: ReturnType<typeof setTimeout> | null = null
const activeSearchKeyword = ref('')

/**
 * 解析搜索接口响应，兼容多种数据结构，更新 tableData 和 totalCount
 * @param {object} res - axios 响应对象
 */
function applySearchResult(res: AxiosResponse<ApiResponse<ImageRecord[]>>): void {
  const responseData = res.data as unknown as CompatibleImageEnvelope
  const payload = responseData.data
  if (Array.isArray(payload)) {
    tableData.value = payload
  } else if (Array.isArray(payload?.items)) {
    tableData.value = payload.items
  } else if (Array.isArray(payload?.list)) {
    tableData.value = payload.list
  } else {
    tableData.value = []
  }

  const rawTotal = Array.isArray(payload) ? responseData.total : payload?.total ?? responseData.total
  const parsedTotal = Number(rawTotal)
  totalCount.value = Number.isFinite(parsedTotal) && parsedTotal >= 0
    ? parsedTotal
    : tableData.value.length
}

async function fetchSearchList(keyword: string): Promise<void> {
  const res = await getImageByName(keyword, {
    page: pageForm.value.page,
    pageSize: pageForm.value.pageSize,
  })
  applySearchResult(res)
}

/**
 * 按关键词搜索影像，带 400ms 防抖；关键词为空时恢复全量列表
 * @param {string} value - 输入框当前值
 */
async function searchImage(value: string): Promise<void> {
  if (searchTimer) {
    clearTimeout(searchTimer)
  }

  searchTimer = setTimeout(async () => {
    const keyword = String(value || '').trim()
    if (!keyword) {
      activeSearchKeyword.value = ''
      pageForm.value.page = 1
      await fetchImageList()
      return
    }

    activeSearchKeyword.value = keyword
    pageForm.value.page = 1
    await fetchSearchList(keyword)
  }, 400)

}
//展示遥感影像
const showImgVisible = ref(false)
const mapInstance = shallowRef<Map | null>(null)
const previewView = ref<{ center: Coordinate; zoom: number }>({
  center: fromLonLat([105, 35]),
  zoom: 4,
})
let wmsLayer: TileLayer<TileWMS> | null = null
const initMap = (): void => {
  // 1. 防止重复初始化
  if (mapInstance.value) {
    // 如果地图已存在，确保它重新计算 DOM 容器大小
    nextTick(() => mapInstance.value?.updateSize())
    return
  }
  // 2. 创建地图实例
  mapInstance.value = new Map({
    target: 'ol-map',
    controls: defaultControls({
      zoom: false,
      rotate: false,
      attribution: false,
    }),
    layers: [
      new TileLayer({
        source: new XYZ({
          url: `https://t0.tianditu.gov.cn/vec_w/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=vec&STYLE=default&TILEMATRIXSET=w&FORMAT=tiles&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}&tk=${tiandituKey}`
        }),
      }),
      new TileLayer({
        source: new XYZ({
          url: `https://t0.tianditu.gov.cn/cva_w/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=cva&STYLE=default&TILEMATRIXSET=w&FORMAT=tiles&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}&tk=${tiandituKey}`
        }),
      }),
    ],
    view: new View({
      center: previewView.value.center, // 中国范围默认视角
      zoom: previewView.value.zoom,
    }),
  });
};

/**
 * 将 wms_url 统一转换为同源相对路径，避免硬编码 host 导致跨域
 * @param {string} rawUrl
 * @returns {string}
 */
const normalizeWmsUrlToRelative = (rawUrl = ''): string => {
  if (!rawUrl) return ''
  const cleanedUrl = String(rawUrl).split('?')[0].split('#')[0]
  if (!cleanedUrl) return ''
  if (cleanedUrl.startsWith('/')) {
    return cleanedUrl
  }

  try {
    const parsedUrl = new URL(cleanedUrl, window.location.origin)
    return parsedUrl.pathname || ''
  } catch {
    return cleanedUrl
  }
}

const removeWmsLayer = (): void => {
  if (mapInstance.value && wmsLayer) {
    mapInstance.value.removeLayer(wmsLayer)
    wmsLayer = null
  }
}
const destroyMap = (): void => {
  if (mapInstance.value) {
    mapInstance.value.setTarget(undefined); // 解绑 DOM
    mapInstance.value = null;
  }
};
/**
 * 打开预览弹窗并在地图上加载对应 WMS 图层，定位到影像 bbox 范围
 * @param {object} item - 影像列表行数据，需含 layer_name / wms_url / bbox
 */
const previewImageOnMap = async (item: ImageRecord): Promise<void> => {
  showImgVisible.value = true

  await nextTick()
  initMap()
  removeWmsLayer()

  if (!item?.layer_name || !item?.wms_url) {
    console.warn('缺少 layer_name 或 wms_url')
    return
  }

  // 统一改为同源相对路径，避免写死 localhost:8080
  const wmsBaseUrl = normalizeWmsUrlToRelative(item.wms_url)
  if (!wmsBaseUrl) {
    console.warn('wms_url 解析失败')
    return
  }

  wmsLayer = new TileLayer({
    source: new TileWMS({
      url: wmsBaseUrl,
      params: {
        LAYERS: `change-detection:${item.layer_name}`, // workspace:layer
        FORMAT: 'image/png',
        TRANSPARENT: true,
        TILED: true,
      },
      serverType: 'geoserver',
      crossOrigin: 'anonymous',
    }),
    opacity: 0.8,
  })

  mapInstance.value?.addLayer(wmsLayer)
  if (item.bbox && Array.isArray(item.bbox) && item.bbox.length === 4) {
    // 1. 将后端的 [经度, 纬度] 范围转换为地图的坐标系范围
    const extent = transformExtent(item.bbox, 'EPSG:4326', 'EPSG:3857')

    // 2. 调整视图拟合该范围
    mapInstance.value?.getView().fit(extent, {
      padding: [50, 50, 50, 50], // 给边界留 50 像素的间距，视觉效果更好
      duration: 1000, // 动画持续时间 1 秒，让“飞”过去的过程更顺滑
      maxZoom: 16, // 限制最大缩放级别，防止小影像被缩放到“满屏像素点”
      callback: () => {
        const view = mapInstance.value?.getView()
        if (!view) {
          return
        }

        const center = view.getCenter()
        const zoom = view.getZoom()
        if (!center || zoom == null) {
          return
        }

        previewView.value = {
          center,
          zoom,
        }
      }
    })
  }
}

function onClickPreview(row: ImageRecord): void {
  previewImageOnMap(row)
}

onBeforeUnmount(() => {
  if (searchTimer) {
    clearTimeout(searchTimer)
  }
  destroyMap()
})
/**
 * 分页切换：更新页码后按当前是否有搜索关键词决定调用搜索还是全量接口
 * @param {number} page - 目标页码
 */
async function changePage(page: number): Promise<void> {
  pageForm.value.page = page
  if (activeSearchKeyword.value) {
    await fetchSearchList(activeSearchKeyword.value)
    return
  }
  await fetchImageList()
}
</script>

<template>
  <div class="database-page">
    <el-card
      class="toolbar-card"
      shadow="never"
    >
      <div class="toolbar-row">
        <el-input
          v-model="searchQuery"
          class="search-input"
          :prefix-icon="Search"
          placeholder="搜索影像名称"
          @input="searchImage"
        />
        <div class="toolbar-actions">
          <el-button
            type="primary"
            :icon="UploadFilled"
            @click="uploadFile"
          >
            上传影像
          </el-button>
        </div>
      </div>
    </el-card>

    <el-card
      shadow="never"
      class="table-card"
    >
      <template #header>
        <div class="table-header">
          <span class="table-title">影像储存仓库</span>
          <el-tag type="info">
            共 {{ imageNumber }} 条数据
          </el-tag>
        </div>
      </template>
      <el-table
        :data="tableData"
        class="asset-table"
        table-layout="fixed"
        style="width: 100%"
      >
        <el-table-column
          prop="image_name"
          label="影像名称"
          align="center"
        />
        <el-table-column
          prop="resolution"
          label="分辨率"
          align="center"
        >
          <template #default="{ row }">
            {{ row.resolution }} m
          </template>
        </el-table-column>
        <el-table-column
          prop="capture_date"
          label="拍摄日期"
          align="center"
        />
        <el-table-column
          prop="satellite"
          label="卫星名称"
          align="center"
        />
        <el-table-column
          prop="image_type"
          label="影像类型"
          align="center"
        />
        <el-table-column
          prop="region_code"
          label="区域代码"
          align="center"
        />
        <el-table-column
          prop="img_path"
          label="影像文件"
          align="center"
        >
          <template #default="{ row }">
            {{ getFileNameFromPath(row.img_path) }}
          </template>
        </el-table-column>
        <el-table-column
          prop="shp_path"
          label="边界文件"
          align="center"
        >
          <template #default="{ row }">
            {{ getFileNameFromPath(row.shp_path) }}
          </template>
        </el-table-column>
        <el-table-column
          label="操作"
          align="center"
        >
          <template #default="{ row }">
            <el-button
              size="small"
              @click="editImage(row)"
            >
              编辑
            </el-button>
            <el-button
              size="small"
              @click="onClickPreview(row)"
            >
              影像预览
            </el-button>
            <el-button
              size="small"
              type="danger"
              @click="deleteImg(row)"
            >
              删除
            </el-button>
          </template>
        </el-table-column>
      </el-table>
      <div class="pagination-wrap">
        <el-pagination
          background
          layout="prev, pager, next"
          :current-page="pageForm.page"
          :page-size="pageForm.pageSize"
          :total="imageNumber"
          @current-change="changePage"
        />
      </div>
    </el-card>
  </div>
  <el-dialog
    v-model="isDialogVisible"
    :title="dialogTitle"
    width="560"
    align-center
    class="upload-dialog"
  >
    <el-form
      ref="imgForm"
      :model="form"
      class="upload-form"
    >
      <el-form-item
        label="影像名称"
        :label-width="formLabelWidth"
        prop="imgName"
      >
        <el-input
          v-model="form.imgName"
          autocomplete="off"
        />
      </el-form-item>
      <el-form-item
        label="影像分辨率"
        :label-width="formLabelWidth"
        prop="imgResolution"
      >
        <el-input
          v-model="form.imgResolution"
          autocomplete="off"
        />
      </el-form-item>
      <el-form-item
        label="拍摄日期"
        :label-width="formLabelWidth"
        prop="imgDate"
      >
        <el-date-picker
          v-model="form.imgDate"
          type="date"
          placeholder="请选择日期"
        />
      </el-form-item>
      <el-form-item
        label="卫星名称"
        :label-width="formLabelWidth"
        prop="imgSatellite"
      >
        <el-input
          v-model="form.imgSatellite"
          autocomplete="off"
        />
      </el-form-item>
      <el-form-item
        label="影像类型"
        :label-width="formLabelWidth"
        prop="imgType"
      >
        <el-input
          v-model="form.imgType"
          autocomplete="off"
        />
      </el-form-item>
      <el-form-item
        label="区域代码"
        :label-width="formLabelWidth"
        prop="imgRegionCode"
      >
        <el-input
          v-model="form.imgRegionCode"
          autocomplete="off"
        />
      </el-form-item>
      <el-form-item
        label="遥感影像"
        :label-width="formLabelWidth"
        class="upload-item"
      >
        <el-upload
          v-model:file-list="tifFileList"
          class="upload-demo"
          action="#"
          :auto-upload="false"
          accept=".tif,.tiff"
          :before-upload="beforeUploadTif"
          :on-preview="handlePreview"
          :on-remove="handleRemove"
          :before-remove="beforeRemove"
          :limit="1"
          :on-exceed="handleTifExceed"
        >
          <el-button type="primary">
            上传遥感影像(.tif)
          </el-button>
        </el-upload>
        <div style="font-size: 12px; color: #909399; margin-top: 6px;">
          请上传 1 个遥感影像文件：.tif 或 .tiff
        </div>
      </el-form-item>
      <el-form-item
        label="边界文件"
        :label-width="formLabelWidth"
        class="upload-item"
      >
        <el-upload
          v-model:file-list="fileList"
          class="upload-demo"
          action="#"
          :auto-upload="false"
          multiple
          accept=".shp,.prj,.dbf"
          :before-upload="beforeUpload"
          :on-preview="handlePreview"
          :on-remove="handleRemove"
          :before-remove="beforeRemove"
          :limit="3"
          :on-exceed="handleExceed"
        >
          <el-button type="primary">
            点击上传文件
          </el-button>
        </el-upload>
        <div style="font-size: 12px; color: #909399; margin-top: 6px;">
          请上传 3 个文件：.shp、.prj、.dbf（每种 1 个）
        </div>
      </el-form-item>
      <el-form-item
        label="上传进度"
        :label-width="formLabelWidth"
      >
        <el-progress :percentage="uploadProgress" />
        <div style="font-size: 12px; color: #909399; margin-top: 6px;">
          {{ uploadProgressText || '尚未开始上传' }}
        </div>
      </el-form-item>
    </el-form>
    <template #footer>
      <div class="dialog-footer">
        <el-button
          type="primary"
          :loading="isSubmitting"
          @click="btnOk"
        >
          确认
        </el-button>
        <el-button
          :disabled="isSubmitting"
          @click="btnCancle"
        >
          取消
        </el-button>
      </div>
    </template>
  </el-dialog>
  <el-dialog
    v-model="showImgVisible"
    title="遥感影像预览"
    width="800"
    @opened="initMap"
    @closed="destroyMap"
  >
    <div class="preview-map-wrap">
      <map-tools
        :map-instance="mapInstance"
        :initial-center="previewView.center"
        :initial-zoom="previewView.zoom"
      />
      <div id="ol-map" />
    </div>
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

.table-header :deep(.el-tag) {
	font-size: 15px;
	line-height: 1;
	padding: 10px 14px;
	border-radius: 8px;
}

.table-header :deep(.el-tag__content) {
	font-size: 15px;
	line-height: 1;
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

.preview-map-wrap {
	position: relative;
}

#ol-map {
	width: 100%;
	height: 400px;
}
</style>
