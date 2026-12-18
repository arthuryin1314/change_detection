<script setup lang="ts">
import { computed, onScopeDispose, ref, watch } from 'vue'
import { isCancel } from 'axios'
import { ElMessage } from 'element-plus'
import type {
  FormInstance,
  UploadFile,
  UploadRawFile,
  UploadUserFile,
} from 'element-plus'
import { getImageDetails } from '@/api/image/catalog'
import { useUsersStore } from '@/stores/users'
import type { ImageRecord } from '@/types/image/catalog'
import {
  createImage,
  editImage,
  type CreateImageInput,
  type EditImageInput,
  type ImageMetadata,
  type ImageUploadProgress,
} from '../imageWorkflow'

const props = defineProps<{
  modelValue: boolean
  image: ImageRecord | null
}>()

const emit = defineEmits<{
  'update:modelValue': [value: boolean]
  saved: []
}>()

const visible = computed({
  get: () => props.modelValue,
  set: value => emit('update:modelValue', value)
})
const dialogTitle = computed(() => props.image ? '编辑影像' : '上传影像')
const formLabelWidth = '88px'
const requiredBoundaryTypes = ['shp', 'prj', 'dbf']
const imageFileTypes = ['tif', 'tiff']
const imgForm = ref<FormInstance | null>(null)
const boundaryFileList = ref<UploadUserFile[]>([])
const imageFileList = ref<UploadUserFile[]>([])
const isPreparing = ref(false)
const isSubmitting = ref(false)
const progress = ref<ImageUploadProgress | null>(null)
const form = ref<ImageMetadata>(emptyMetadata())
let formLoadSequence = 0
const users = useUsersStore()
const dialogLifetime = new AbortController()
const signal = dialogLifetime.signal
watch(() => users.sessionVersion, () => dialogLifetime.abort(), { flush: 'sync' })
onScopeDispose(() => dialogLifetime.abort())

const uploadProgress = computed(() => progress.value?.percentage ?? 0)
const uploadProgressText = computed(() => {
  if (!progress.value) return '尚未开始上传'
  if (progress.value.phase === 'hashing') return '计算文件指纹中...'
  if (progress.value.phase === 'uploading') {
    return `分片上传中（${progress.value.uploadedChunks}/${progress.value.totalChunks}）`
  }
  return props.image ? '保存中...' : '合并文件中...'
})

function emptyMetadata(): ImageMetadata {
  return {
    imageName: '',
    resolution: '',
    captureDate: '',
    satellite: '',
    imageType: '',
    regionCode: '',
  }
}

function getFileNameFromPath(path: string | null | undefined = ''): string {
  if (!path) return ''
  const segments = String(path).split(/[/\\]/)
  return segments[segments.length - 1] || ''
}

function getFileExt(fileName = ''): string {
  return fileName.split('.').pop()?.toLowerCase() || ''
}

function createUploadedFileItem(
  path: string | null | undefined,
  uidOffset: number,
): UploadUserFile | null {
  if (!path) return null
  return {
    name: getFileNameFromPath(path),
    url: path,
    status: 'success',
    uid: Date.now() + uidOffset,
  }
}

function fillForm(image: Partial<ImageRecord>): void {
  form.value = {
    imageName: image.image_name || '',
    resolution: image.resolution || '',
    captureDate: image.capture_date || '',
    satellite: image.satellite || '',
    imageType: image.image_type || '',
    regionCode: image.region_code || '',
  }
  const tifItem = createUploadedFileItem(image.img_path, 0)
  imageFileList.value = tifItem ? [tifItem] : []
  boundaryFileList.value = [image.shp_path, image.dbf_path, image.prj_path]
    .map((path, index) => createUploadedFileItem(path, index + 10))
    .filter((file): file is UploadUserFile => file !== null)
}

function resetForm(): void {
  formLoadSequence += 1
  isPreparing.value = false
  imgForm.value?.resetFields()
  form.value = emptyMetadata()
  boundaryFileList.value = []
  imageFileList.value = []
  progress.value = null
}

async function prepareForm(image: ImageRecord | null): Promise<void> {
  resetForm()
  const sequence = formLoadSequence
  if (!image) return
  fillForm(image)
  isPreparing.value = true
  try {
    const detail = await getImageDetails(image.id)
    if (
      !signal.aborted
      && sequence === formLoadSequence
      && props.modelValue
      && props.image?.id === image.id
    ) fillForm({ ...image, ...detail })
  } catch (error) {
    if (signal.aborted || isCancel(error)) return
    console.error(error)
    if (
      sequence === formLoadSequence
      && props.modelValue
      && props.image?.id === image.id
    ) {
      ElMessage.warning('影像详情获取失败')
    }
  } finally {
    if (sequence === formLoadSequence) isPreparing.value = false
  }
}

function removeFile(file: UploadFile): void {
  ElMessage.info(`已移除 ${file.name}`)
}

function removeSelectedFile(list: typeof imageFileList, file: UploadFile): void {
  list.value = list.value.filter(item => item.uid !== file.uid)
}

function handleImageFileChange(file: UploadFile): void {
  if (!imageFileTypes.includes(getFileExt(file.name))) {
    removeSelectedFile(imageFileList, file)
    ElMessage.warning('遥感影像仅支持 .tif 或 .tiff 文件')
  }
}

function handleBoundaryFileChange(file: UploadFile): void {
  const extension = getFileExt(file.name)
  if (!requiredBoundaryTypes.includes(extension)) {
    removeSelectedFile(boundaryFileList, file)
    ElMessage.warning('仅支持上传 .shp、.prj、.dbf 文件')
    return
  }
  const duplicateCount = boundaryFileList.value
    .filter(item => getFileExt(item.name) === extension)
    .length
  if (duplicateCount > 1) {
    removeSelectedFile(boundaryFileList, file)
    ElMessage.warning(`已存在 .${extension} 文件，每种类型仅允许 1 个`)
  }
}

function handleBoundaryExceed(): void {
  ElMessage.warning('最多上传 3 个文件')
}

function handleImageExceed(): void {
  ElMessage.warning('遥感影像仅允许上传 1 个文件')
}

function collectBoundaryFiles(): File[] {
  return boundaryFileList.value
    .map(file => file.raw)
    .filter((file): file is UploadRawFile => Boolean(file))
}

function validateForm(): boolean {
  if (!form.value.imageName || !form.value.resolution || !form.value.captureDate) {
    ElMessage.warning('请先填写影像名称、分辨率和拍摄日期')
    return false
  }
  if (!boundaryFileList.value.length) {
    ElMessage.warning('请至少选择一个边界文件')
    return false
  }
  if (!imageFileList.value.length) {
    ElMessage.warning('请上传遥感影像文件（.tif）')
    return false
  }
  if (imageFileList.value.length !== 1) {
    ElMessage.warning('遥感影像仅支持上传 1 个 .tif 文件')
    return false
  }
  if (boundaryFileList.value.length !== 3) {
    ElMessage.warning('请上传且仅上传 3 个文件：.shp、.prj、.dbf')
    return false
  }
  const uploadedTypes = boundaryFileList.value.map(file => getFileExt(file.name))
  if (!requiredBoundaryTypes.every(type => uploadedTypes.includes(type))) {
    ElMessage.warning('文件类型不完整，必须包含 .shp、.prj、.dbf')
    return false
  }
  return true
}

function updateProgress(value: ImageUploadProgress): void {
  progress.value = value
}

async function submit(): Promise<void> {
  if (signal.aborted || isPreparing.value || isSubmitting.value || !validateForm()) return
  const boundaryFiles = collectBoundaryFiles()
  const imageFile = imageFileList.value[0]?.raw
  isSubmitting.value = true
  try {
    if (props.image) {
      if (boundaryFiles.length > 0 && boundaryFiles.length !== 3) {
        ElMessage.warning('替换边界文件时请重新选择完整的 .shp、.prj、.dbf 文件')
        return
      }
      const input: EditImageInput = {
        ...form.value,
        ...(imageFile ? { imageFile } : {}),
        ...(boundaryFiles.length === 3
          ? { boundaryFiles: boundaryFiles as [File, File, File] }
          : {}),
      }
      await editImage(props.image.id, input, updateProgress, signal)
      if (signal.aborted) return
      ElMessage.success('影像编辑成功')
    } else {
      if (!imageFile) {
        ElMessage.warning('未读取到遥感影像文件，请重新选择')
        return
      }
      const input: CreateImageInput = {
        ...form.value,
        imageFile,
        boundaryFiles: boundaryFiles as [File, File, File],
      }
      await createImage(input, updateProgress, signal)
      if (signal.aborted) return
      ElMessage.success('影像上传成功')
    }
    emit('saved')
    visible.value = false
  } catch (error) {
    if (signal.aborted || isCancel(error)) return
    console.error(error)
    ElMessage.error(error instanceof Error ? error.message : '操作失败，请稍后重试')
  } finally {
    isSubmitting.value = false
  }
}

watch(
  [() => props.modelValue, () => props.image],
  ([isOpen, image]) => {
    if (isOpen) void prepareForm(image)
  },
  { immediate: true },
)
</script>

<template>
  <el-dialog
    v-model="visible"
    :title="dialogTitle"
    width="560"
    align-center
    class="upload-dialog"
    :close-on-click-modal="!isSubmitting"
    :close-on-press-escape="!isSubmitting"
    :show-close="!isSubmitting"
    @closed="resetForm"
  >
    <el-form
      ref="imgForm"
      :model="form"
      :disabled="isPreparing || isSubmitting"
      class="upload-form"
    >
      <el-form-item
        label="影像名称"
        :label-width="formLabelWidth"
        prop="imageName"
      >
        <el-input
          v-model="form.imageName"
          autocomplete="off"
        />
      </el-form-item>
      <el-form-item
        label="影像分辨率"
        :label-width="formLabelWidth"
        prop="resolution"
      >
        <el-input
          v-model="form.resolution"
          autocomplete="off"
        />
      </el-form-item>
      <el-form-item
        label="拍摄日期"
        :label-width="formLabelWidth"
        prop="captureDate"
      >
        <el-date-picker
          v-model="form.captureDate"
          type="date"
          placeholder="请选择日期"
        />
      </el-form-item>
      <el-form-item
        label="卫星名称"
        :label-width="formLabelWidth"
        prop="satellite"
      >
        <el-input
          v-model="form.satellite"
          autocomplete="off"
        />
      </el-form-item>
      <el-form-item
        label="影像类型"
        :label-width="formLabelWidth"
        prop="imageType"
      >
        <el-input
          v-model="form.imageType"
          autocomplete="off"
        />
      </el-form-item>
      <el-form-item
        label="区域代码"
        :label-width="formLabelWidth"
        prop="regionCode"
      >
        <el-input
          v-model="form.regionCode"
          autocomplete="off"
        />
      </el-form-item>
      <el-form-item
        label="遥感影像"
        :label-width="formLabelWidth"
        class="upload-item"
      >
        <el-upload
          v-model:file-list="imageFileList"
          class="upload-demo"
          action="#"
          :auto-upload="false"
          accept=".tif,.tiff"
          :on-change="handleImageFileChange"
          :on-preview="file => console.log('预览文件:', file.name)"
          :on-remove="removeFile"
          :limit="1"
          :on-exceed="handleImageExceed"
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
          v-model:file-list="boundaryFileList"
          class="upload-demo"
          action="#"
          :auto-upload="false"
          multiple
          accept=".shp,.prj,.dbf"
          :on-change="handleBoundaryFileChange"
          :on-preview="file => console.log('预览文件:', file.name)"
          :on-remove="removeFile"
          :limit="3"
          :on-exceed="handleBoundaryExceed"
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
          {{ uploadProgressText }}
        </div>
      </el-form-item>
    </el-form>
    <template #footer>
      <div class="dialog-footer">
        <el-button
          type="primary"
          :loading="isSubmitting"
          :disabled="isPreparing"
          @click="submit"
        >
          确认
        </el-button>
        <el-button
          :disabled="isSubmitting"
          @click="visible = false"
        >
          取消
        </el-button>
      </div>
    </template>
  </el-dialog>
</template>

<style scoped>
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
