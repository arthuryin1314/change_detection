<script setup lang="ts">
import { computed, onScopeDispose, ref, watch } from 'vue'
import { ElMessage } from 'element-plus'
import type {
  FormInstance,
  UploadFile,
  UploadRawFile,
  UploadUserFile,
} from 'element-plus'
import { getImageDetails, queryImages } from '@/api/image/catalog'
import { useUsersStore } from '@/stores/users'
import type { ImageRecord } from '@/types/image/catalog'
import { getRequestError, isWriteOutcomeUnconfirmed } from '@/utils/http/apiError'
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
  'closedAfterUncertainSave': []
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
type ImageFormField = keyof ImageMetadata | 'imageFile' | 'boundaryFiles'
const formError = ref<{ field?: ImageFormField; message: string } | null>(null)
const verification = ref<null | { status: 'pending' | 'loading' } | { status: 'error'; message: string }
  | { status: 'ready'; items: ImageRecord[]; total: number; page: number }>(null)
const checkPageSize = 10
let hadUncertainSave = false
const formFields: Readonly<Record<string, ImageFormField>> = {
  imageName: 'imageName', resolution: 'resolution', captureDate: 'captureDate',
  satellite: 'satellite', imageType: 'imageType', regionCode: 'regionCode',
  boundaryFiles: 'boundaryFiles', imageFile: 'imageFile', uploadId: 'imageFile', fileName: 'imageFile',
  fileSize: 'imageFile', chunkSize: 'imageFile', totalChunks: 'imageFile',
  fileHash: 'imageFile', chunk: 'imageFile',
}
const form = ref<ImageMetadata>(emptyMetadata())
let formLoadSequence = 0
const users = useUsersStore()
const dialogLifetime = new AbortController()
const signal = dialogLifetime.signal
watch(() => users.sessionVersion, () => dialogLifetime.abort(), { flush: 'sync' })
onScopeDispose(() => dialogLifetime.abort())

const uploadProgress = computed(() => progress.value?.percentage ?? 0)
const saving = computed(() => progress.value?.phase === 'saving')
const uploadProgressText = computed(() => {
  if (!progress.value) return '尚未开始上传'
  const { phase, percentage, taskStatus } = progress.value
  if (taskStatus?.state === 'waiting' && taskStatus.reason === 'upload') {
    return '服务器正忙，有影像分片在排队。轮到后会自动上传，请暂时留在本页。'
  }
  if (taskStatus?.state === 'waiting' && taskStatus.reason === 'disk') {
    return '服务器正在保存其他影像，本次保存已排队。轮到后会自动继续，请暂时留在本页。'
  }
  if (phase === 'hashing') return '正在检查影像文件，请暂时留在本页。'
  if (phase === 'uploading') {
    return `正在上传影像（${percentage}%），请暂时留在本页。`
  }
  return '正在保存影像，请暂时留在本页。'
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
  isSubmitting.value = false
  imgForm.value?.resetFields()
  form.value = emptyMetadata()
  boundaryFileList.value = []
  imageFileList.value = []
  progress.value = null
  formError.value = null
  verification.value = null
  hadUncertainSave = false
}

function closeForm(): void {
  if (hadUncertainSave) emit('closedAfterUncertainSave')
  resetForm()
}

async function prepareForm(image: ImageRecord | null, detailSignal: AbortSignal): Promise<void> {
  resetForm()
  const sequence = formLoadSequence
  if (!image) return
  fillForm(image)
  isPreparing.value = true
  try {
    const detail = await getImageDetails(image.id, undefined, { signal: detailSignal, silentError: true })
    if (
      !detailSignal.aborted
      && sequence === formLoadSequence
      && props.modelValue
      && props.image?.id === image.id
    ) fillForm({ ...image, ...detail })
  } catch (error) {
    if (detailSignal.aborted || sequence !== formLoadSequence || !props.modelValue) return
    const failure = getRequestError(error, '暂时无法读取完整的影像资料，请关闭编辑窗口后重新打开。')
    if (!failure.notified && failure.kind !== 'cancelled') formError.value = { message: failure.message }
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
    ElMessage.warning(`已经选过一个 .${extension} 文件。要换文件，请先移除原来的。`)
  }
}

function handleBoundaryExceed(): void {
  ElMessage.warning('最多选择 3 个边界文件。要换文件，请先移除原来的。')
}

function handleImageExceed(): void {
  ElMessage.warning('只能选择 1 个遥感影像文件。要换文件，请先移除原来的。')
}

function collectBoundaryFiles(): File[] {
  return boundaryFileList.value
    .map(file => file.raw)
    .filter((file): file is UploadRawFile => Boolean(file))
}

function showFieldError(field: ImageFormField, message: string): false {
  formError.value = { field, message }
  imgForm.value?.scrollToField(field)
  return false
}

function errorFor(field: ImageFormField): string | undefined {
  return formError.value?.field === field ? formError.value.message : undefined
}

function validateForm(): boolean {
  if (!form.value.imageName.trim()) return showFieldError('imageName', '请输入影像名称。')
  if (!form.value.resolution) return showFieldError('resolution', '请输入影像分辨率。')
  if (!form.value.captureDate) return showFieldError('captureDate', '请选择拍摄日期。')
  if (imageFileList.value.length !== 1) {
    return showFieldError('imageFile', '请选择一个 .tif 或 .tiff 影像文件。')
  }
  const uploadedTypes = boundaryFileList.value.map(file => getFileExt(file.name))
  const missing = requiredBoundaryTypes.filter(type => !uploadedTypes.includes(type))
  if (missing.length > 0) {
    return showFieldError('boundaryFiles', `缺少 ${missing.map(type => `.${type}`).join('、')}，请选择对应的边界文件。`)
  }
  return true
}

function updateProgress(value: ImageUploadProgress): void {
  progress.value = value
}

async function checkSavedImage(page = 1): Promise<void> {
  if (verification.value === null || verification.value.status === 'loading') return
  const sequence = formLoadSequence
  const isCurrent = () => !signal.aborted && sequence === formLoadSequence && props.modelValue
  verification.value = { status: 'loading' }
  try {
    const options = { signal, silentError: true }
    const data = props.image === null
      ? await queryImages({ page, pageSize: checkPageSize, keyword: form.value.imageName.trim() }, options)
      : { items: [await getImageDetails(props.image.id, undefined, options)], total: 1 }
    if (isCurrent()) verification.value = { status: 'ready', items: data.items, total: data.total, page }
  } catch (cause) {
    if (!isCurrent()) return
    const failure = getRequestError(cause, '暂时无法读取影像列表。')
    if (!failure.notified && failure.kind !== 'cancelled') {
      verification.value = { status: 'error', message: failure.message }
    }
  }
}

function resumeAfterVerification(): void {
  if (verification.value?.status !== 'ready') return
  verification.value = null
  formError.value = null
}

async function submit(): Promise<void> {
  if (signal.aborted || isPreparing.value || isSubmitting.value || verification.value !== null) return
  formError.value = null
  if (!validateForm()) return
  const sequence = formLoadSequence
  const isCurrent = () => !signal.aborted && sequence === formLoadSequence && props.modelValue
  const onProgress = (value: ImageUploadProgress) => { if (isCurrent()) updateProgress(value) }
  const boundaryFiles = collectBoundaryFiles()
  const imageFile = imageFileList.value[0]?.raw
  isSubmitting.value = true
  progress.value = null
  try {
    if (props.image) {
      if (boundaryFiles.length > 0 && boundaryFiles.length !== 3) {
        showFieldError('boundaryFiles', '替换边界文件时，请重新选择完整的 .shp、.prj、.dbf 文件。')
        return
      }
      const input: EditImageInput = {
        ...form.value,
        ...(imageFile ? { imageFile } : {}),
        ...(boundaryFiles.length === 3
          ? { boundaryFiles: boundaryFiles as [File, File, File] }
          : {}),
      }
      await editImage(props.image.id, input, onProgress, signal)
      if (!isCurrent()) return
      ElMessage.success('影像编辑成功')
    } else {
      if (!imageFile) {
        showFieldError('imageFile', '未读取到影像文件，请重新选择。')
        return
      }
      const input: CreateImageInput = {
        ...form.value,
        imageFile,
        boundaryFiles: boundaryFiles as [File, File, File],
      }
      await createImage(input, onProgress, signal)
      if (!isCurrent()) return
      ElMessage.success('影像上传成功')
    }
    visible.value = false
  } catch (error) {
    if (!isCurrent()) return
    const failure = getRequestError(error, '暂时无法保存影像，请稍后再点“确认”。', 'upload')
    if (failure.notified || failure.kind === 'cancelled') return
    const field = failure.data?.field === undefined ? undefined : formFields[failure.data.field]
    if (field !== undefined) {
      showFieldError(field, failure.message)
    } else if (failure.data?.error_code === 'RESOURCE_BUSY') {
      hadUncertainSave = true
      verification.value = { status: 'pending' }
      formError.value = {
        message: failure.data.auto_retry === true
          ? '上次保存仍在处理，系统会自动继续。资料和文件都还在，稍后可点“查看影像列表”核对，无需重复提交。'
          : '上次保存仍在处理，系统不会自动重试。资料和文件都还在，请稍后点“查看影像列表”核对，先不要重复提交。',
      }
    } else if (failure.data?.actions?.includes('check_upload') && failure.data.status !== 'UNCONFIRMED') {
      verification.value = { status: 'pending' }
      formError.value = { message: `${failure.message} 资料和文件都还在，可点“查看影像列表”核对。` }
    } else if (isWriteOutcomeUnconfirmed(failure)) {
      if (saving.value) {
        hadUncertainSave = true
        const reason = failure.kind === 'server' ? `${failure.message}。` : ''
        verification.value = { status: 'pending' }
        formError.value = {
          message: failure.kind === 'network'
            ? '网络已断开，暂时无法确认影像是否已保存。资料和选中的文件都还在。网络恢复后，请先点“查看影像列表”核对，避免重复上传。'
            : `${reason}暂时无法确认影像是否已保存。资料和选中的文件都还在，请先点“查看影像列表”核对，避免重复提交。`,
        }
      } else if (failure.kind === 'network') {
        formError.value = { message: '网络中断，上传未完成。资料和选中的文件都还在。网络恢复后，点“确认”继续上传。' }
      } else {
        formError.value = { message: `${failure.message.replace(/[。！]$/, '')}。已保留资料和选中的文件。稍后可点“确认”继续上传。` }
      }
    } else {
      formError.value = { message: failure.message }
    }
  } finally {
    if (sequence === formLoadSequence) {
      isSubmitting.value = false
      progress.value = null
    }
  }
}

watch(
  [() => props.modelValue, () => props.image],
  ([isOpen, image], _previous, onCleanup) => {
    if (!isOpen) return
    const detail = new AbortController()
    onCleanup(() => detail.abort())
    void prepareForm(image, AbortSignal.any([signal, detail.signal]))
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
    @closed="closeForm"
  >
    <el-form
      ref="imgForm"
      :model="form"
      :disabled="isPreparing || isSubmitting || verification !== null"
      class="upload-form"
    >
      <el-form-item
        label="影像名称"
        :label-width="formLabelWidth"
        prop="imageName"
        :error="errorFor('imageName')"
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
        :error="errorFor('resolution')"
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
        :error="errorFor('captureDate')"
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
        :error="errorFor('satellite')"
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
        :error="errorFor('imageType')"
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
        :error="errorFor('regionCode')"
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
        prop="imageFile"
        :error="errorFor('imageFile')"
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
        prop="boundaryFiles"
        :error="errorFor('boundaryFiles')"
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
        v-if="isSubmitting && progress !== null"
        label="处理进度"
        :label-width="formLabelWidth"
      >
        <el-progress
          v-if="progress.phase === 'uploading'"
          :percentage="uploadProgress"
        />
        <div
          role="status"
          class="upload-progress-copy"
        >
          {{ uploadProgressText }}
        </div>
      </el-form-item>
    </el-form>
    <p
      v-if="formError !== null && formError.field === undefined && (verification === null || verification.status === 'pending' || verification.status === 'loading')"
      role="alert"
      class="form-error"
    >
      {{ formError.message }}
    </p>
    <p
      v-if="verification?.status === 'error'"
      role="alert"
      class="form-error"
    >
      {{ verification.message }} 资料和文件都还在本页，请稍后再点“查看影像列表”核对。
    </p>
    <section
      v-if="verification?.status === 'ready'"
      aria-label="影像列表查询结果"
    >
      <p v-if="verification.total === 0">
        暂未查到影像，可能还在处理。请稍后再点“查看影像列表”，先不要重复上传。
      </p>
      <p v-else>
        以下是系统查到的影像，请与当前表单核对。如果已经保存，直接关闭窗口即可。
      </p>
      <ul v-if="verification.items.length > 0">
        <li
          v-for="record in verification.items"
          :key="record.id"
        >
          {{ record.image_name }} · {{ record.capture_date }} · {{ getFileNameFromPath(record.img_path) }}
          <template v-if="image !== null">
            <div>
              分辨率 {{ record.resolution }} · 卫星 {{ record.satellite || '未填写' }}
            </div>
            <div>
              影像类型 {{ record.image_type || '未填写' }} · 区域代码 {{ record.region_code || '未填写' }}
            </div>
            <div>
              系统保存的边界文件 {{ [record.shp_path, record.prj_path, record.dbf_path].map(getFileNameFromPath).filter(Boolean).join('、') }}
            </div>
          </template>
        </li>
      </ul>
      <el-pagination
        v-if="verification.total > checkPageSize"
        layout="prev, pager, next"
        :current-page="verification.page"
        :page-size="checkPageSize"
        :total="verification.total"
        @current-change="checkSavedImage"
      />
    </section>
    <template #footer>
      <div class="dialog-footer">
        <el-button
          v-if="verification === null"
          type="primary"
          :loading="isSubmitting"
          :disabled="isPreparing"
          @click="submit"
        >
          确认
        </el-button>
        <el-button
          v-else
          type="primary"
          :loading="verification.status === 'loading'"
          @click="checkSavedImage()"
        >
          查看影像列表
        </el-button>
        <el-button
          v-if="verification?.status === 'ready'"
          @click="resumeAfterVerification"
        >
          确认未保存，返回表单
        </el-button>
        <el-button
          :disabled="isSubmitting"
          @click="visible = false"
        >
          {{ verification === null ? '取消' : '关闭' }}
        </el-button>
      </div>
    </template>
  </el-dialog>
</template>

<style scoped>
.upload-form {
  padding-top: 4px;
}

.form-error {
  color: var(--el-color-danger);
}

.upload-form :deep(.el-form-item) {
  margin-bottom: 18px;
}

.upload-form :deep(.el-form-item__error) {
  position: static;
  width: 100%;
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

.upload-progress-copy {
  font-size: 12px;
  color: #606266;
  margin-top: 6px;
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
