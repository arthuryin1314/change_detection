<script setup lang="ts">
import { computed, onScopeDispose, ref, shallowRef, useTemplateRef, watch } from 'vue'
import { ElMessage } from 'element-plus'
import type {
  CheckboxValueType,
  FormInstance,
  UploadFile,
  UploadUserFile,
} from 'element-plus'
import { getImageDetails, getImageMutationPreview, queryImages, readImageMutationConflict } from '@/api/image/catalog'
import { useUsersStore } from '@/stores/users'
import type { ImageMetadataSuggestion, ImageRecord, ImageReference } from '@/types/image/catalog'
import type { ImageUploadDraft, ImageUploadSession } from '@/types/image/uploads'
import { getRequestError, isWriteOutcomeUnconfirmed } from '@/utils/http/apiError'
import { formatImageResolution, imageResolutionAxes } from '@/utils/image/resolution'
import { newImageUploadHashLayout, prepareImageUploadHash, type PreparedImageUploadHash } from '../imageUploadFingerprint'
import {
  createImage,
  editImage,
  ImageReplacementVersionUnknown,
  ImageUploadFileMismatch,
  replaceImage,
  resumeImageUpload,
  type EditImageInput,
  type ImageMetadata,
  type ImageUploadProgress,
} from '../imageWorkflow'
import { useImageMetadataPrefill } from '../useImageMetadataPrefill'
import { useImageUploadControl } from '../useImageUploadControl'
import { imageSavedNextSteps, useImageUploadRecovery } from '../useImageUploadRecovery'
import ImageMetadataInput from './ImageMetadataInput.vue'
import ImageReferences from './ImageReferences.vue'
import ImageUploadProgressPanel from './ImageUploadProgress.vue'

const props = defineProps<{
  modelValue: boolean
  image: ImageRecord | null
  uploadDraft?: ImageUploadDraft | null
}>()

const emit = defineEmits<{
  'update:modelValue': [value: boolean]
  'closedAfterUncertainSave': []
  'refreshCatalog': []
  'uploadDraftsChanged': []
}>()

const visible = computed({
  get: () => props.modelValue,
  set: value => emit('update:modelValue', value)
})
const formLabelWidth = '152px'
const imageFileTypeError = '请选择 .tif 或 .tiff 影像文件。'
const resolutionPattern = /^(?:\d+(?:\.\d{1,4})?|\.\d{1,4})$/u
const metadataLengthLimits = [
  ['imageName', '影像名称', 255],
  ['satellite', '卫星名称', 200],
  ['imageType', '影像类型', 50],
  ['regionCode', '区域代码', 20],
] as const
const imgForm = ref<FormInstance | null>(null)
const imageFileList = ref<UploadUserFile[]>([])
const invalidImageFile = shallowRef(false)
const isPreparing = ref(false)
const isSubmitting = ref(false)
const progress = ref<ImageUploadProgress | null>(null)
const confirmingCancel = shallowRef(false)
type ReplacementBlockReason = 'reference' | 'version' | 'missing'
const replacementBlock = shallowRef<{ reason: ReplacementBlockReason; references: ImageReference[] } | null>(null)
const replacementNotice = useTemplateRef<HTMLElement>('replacement-notice')
watch(replacementBlock, block => {
  if (block !== null) replacementNotice.value?.focus()
}, { flush: 'post' })
const replacementBlockMessages: Record<ReplacementBlockReason, string> = {
  reference: '原图仍被以下记录使用，无法替换。处理后可再次确认替换。',
  version: '本次编辑对应的原图已变更或无法核对。请关闭窗口，从影像列表重新打开编辑。',
  missing: '目标影像已删除。已保留资料，可作为新影像上传。',
}
const replacementAlternative = shallowRef<{ kind: 'create' } | { kind: 'metadata'; imageId: number } | null>(null)
const editingImageVersion = shallowRef<string>()
type ImageFormField = keyof ImageMetadata | 'imageFile'
const formError = ref<{ field?: ImageFormField; message: string } | null>(null)
const verification = ref<null | { status: 'pending' | 'loading' } | { status: 'error'; message: string }
  | { status: 'ready'; items: ImageRecord[]; total: number; page: number }>(null)
const checkPageSize = 10
let hadUncertainSave = false
const formFields: Readonly<Record<string, ImageFormField>> = {
  imageName: 'imageName', captureDate: 'captureDate',
  resolution: 'resolutionX', resolutionX: 'resolutionX', resolutionY: 'resolutionY',
  satellite: 'satellite', imageType: 'imageType', regionCode: 'regionCode', regionVersion: 'regionCode',
  imageFile: 'imageFile', uploadId: 'imageFile', fileName: 'imageFile',
  fileSize: 'imageFile', chunkSize: 'imageFile', totalChunks: 'imageFile',
  fileHash: 'imageFile', chunk: 'imageFile',
}
const form = ref<ImageMetadata>(emptyMetadata())
const originalRegion = shallowRef<{ code: string; name: string | null } | null>(null)
const selectedRegion = shallowRef<{ label: string | null; version: string | null } | null>(null)
const selectedRegionLabel = computed(() => {
  if (selectedRegion.value !== null) return selectedRegion.value.label
  if (originalRegion.value?.code === form.value.regionCode) return originalRegion.value.name
  return null
})
const separateResolution = shallowRef(false)
let formLoadSequence = 0
const users = useUsersStore()
const dialogLifetime = new AbortController()
const signal = dialogLifetime.signal
let formSignal = signal
let preparedHash: PreparedImageUploadHash | undefined
watch(() => users.sessionVersion, () => dialogLifetime.abort(), { flush: 'sync' })
onScopeDispose(() => dialogLifetime.abort())
const recovery = useImageUploadRecovery(signal, () => emit('uploadDraftsChanged'))
const { draft, receipt: uploadReceipt, status: recoveryStatus, checking: isCheckingUpload, error: uploadCheckError, message: uploadStatusMessage } = recovery
const targetImageId = computed(() => {
  if (replacementAlternative.value?.kind === 'create') return null
  if (replacementAlternative.value?.kind === 'metadata') return replacementAlternative.value.imageId
  return draft.value?.upload.purpose === 'replace' ? draft.value.upload.targetImageId : props.image?.id ?? null
})
const dialogTitle = computed(() => targetImageId.value === null ? '上传影像' : '编辑影像')
const prefill = useImageMetadataPrefill(form, separateResolution, signal)
const { inspection } = prefill
const resuming = computed(() => draft.value !== null && recoveryStatus.value !== 'expired')
const rawImageFile = computed(() => imageFileList.value[0]?.raw)
const needsRecoveryFile = computed(() => recoveryStatus.value === 'unknown' || recoveryStatus.value === 'uploading'
  || (uploadReceipt.value?.status === 'paused' && uploadReceipt.value.uploadedBytes < uploadReceipt.value.fileSize))
const canSelectFile = computed(() => !resuming.value || needsRecoveryFile.value || (rawImageFile.value !== undefined
  && ['paused', 'awaiting_confirmation'].includes(recoveryStatus.value)))
const mustSelectFile = computed(() => resuming.value ? needsRecoveryFile.value : targetImageId.value === null || draft.value !== null)
const selectedImageFile = computed(() => canSelectFile.value ? rawImageFile.value : undefined)
const isReading = computed(() => canSelectFile.value && inspection.value?.status === 'reading')
const missingCrs = computed(() => canSelectFile.value && inspection.value?.status === 'ready' && inspection.value.metadata.missingCrs)
const missingCrsMessage = '影像缺少坐标系，请补齐坐标系后重新导出 GeoTIFF，再选择文件。'
const canSubmitUpload = computed(() => (replacementBlock.value === null || replacementBlock.value.reason === 'reference')
  && (!resuming.value || ['unknown', 'uploading', 'paused', 'awaiting_confirmation'].includes(recoveryStatus.value)))
const canCheckUpload = computed(() => resuming.value && recoveryStatus.value !== 'saved' && recoveryStatus.value !== 'cancelled')
const canCancelUpload = computed(() => canCheckUpload.value && recoveryStatus.value !== 'processing')
watch(canCancelUpload, allowed => { if (!allowed) confirmingCancel.value = false })
watch(recoveryStatus, status => {
  if (['processing', 'saved', 'cancelled', 'expired'].includes(status)) formError.value = null
})
const saving = computed(() => progress.value?.phase === 'saving')
const canPauseUpload = computed(() => recoveryStatus.value === 'uploading'
  || (recoveryStatus.value === 'awaiting_confirmation' && !saving.value))
const submitLabel = computed(() => {
  if (resuming.value) return recoveryStatus.value === 'awaiting_confirmation' ? '确认保存' : '继续上传'
  if (targetImageId.value === null) return '确认上传'
  return selectedImageFile.value || draft.value !== null ? '确认替换原图' : '确认'
})
const captureDateHelp = computed(() => {
  if (inspection.value === null || inspection.value.status === 'reading') return ''
  const captureDate = inspection.value.status === 'ready' ? inspection.value.metadata.captureDate : null
  if (!captureDate) return '未从文件确认拍摄日期，请核对后填写。'
  const label = captureDate.source.startsWith('ACQUISITION_') ? '影像采集日期' : '原始拍摄时间'
  return `原图拍摄日期 ${captureDate.value}（${label}标签，${captureDate.source}）。`
})

const control = useImageUploadControl(recovery, {
  isOpen: () => props.modelValue,
  isSubmitting: () => isSubmitting.value,
  isSaving: () => saving.value,
  file: () => rawImageFile.value,
  signal: () => formSignal,
  continueTransfer: () => submit(true),
})
const { offline, notice: transferNotice } = control
const closeLocked = computed(() => isCheckingUpload.value || (isSubmitting.value && recoveryStatus.value !== 'processing'))

function emptyMetadata(): ImageMetadata {
  return {
    imageName: '',
    resolutionX: '',
    resolutionY: '',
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

function fillForm(image: ImageRecord): void {
  editingImageVersion.value = image.image_version
  const { x, y } = imageResolutionAxes(image)
  originalRegion.value = { code: image.region_code ?? '', name: image.region_name }
  separateResolution.value = x !== y
  form.value = {
    imageName: image.image_name || '',
    resolutionX: x ?? '',
    resolutionY: y ?? '',
    captureDate: image.capture_date || '',
    satellite: image.satellite || '',
    imageType: image.image_type || '',
    regionCode: originalRegion.value.code,
  }
  imageFileList.value = image.img_path ? [{
    name: getFileNameFromPath(image.img_path),
    status: 'success',
    uid: image.id,
  }] : []
}

function resetForm(): void {
  formLoadSequence += 1
  control.reset()
  prefill.reset()
  isPreparing.value = false
  isSubmitting.value = false
  imgForm.value?.resetFields()
  form.value = emptyMetadata()
  originalRegion.value = null
  selectedRegion.value = null
  separateResolution.value = false
  imageFileList.value = []
  invalidImageFile.value = false
  progress.value = null
  confirmingCancel.value = false
  replacementBlock.value = null
  replacementAlternative.value = null
  editingImageVersion.value = undefined
  formError.value = null
  verification.value = null
  hadUncertainSave = false
  recovery.load(null)
}

function closeForm(): void {
  if (hadUncertainSave) emit('closedAfterUncertainSave')
  resetForm()
}

async function prepareForm(image: ImageRecord | null, uploadDraft: ImageUploadDraft | null, detailSignal: AbortSignal): Promise<void> {
  resetForm()
  const sequence = formLoadSequence
  if (uploadDraft !== null) {
    recovery.load(uploadDraft)
    const metadata = uploadDraft.metadata
    form.value = {
      imageName: metadata.imageName,
      resolutionX: metadata.resolutionX,
      resolutionY: metadata.resolutionY,
      captureDate: metadata.captureDate,
      satellite: metadata.satellite,
      imageType: metadata.imageType,
      regionCode: metadata.regionCode ?? uploadDraft.originalRegionCode ?? '',
    }
    if (uploadDraft.originalRegionCode !== undefined) {
      originalRegion.value = { code: uploadDraft.originalRegionCode, name: null }
    }
    if (metadata.regionVersion !== undefined) {
      selectedRegion.value = { label: null, version: metadata.regionVersion || null }
    }
    separateResolution.value = metadata.resolutionX !== metadata.resolutionY
    for (const field of ['imageName', 'captureDate', 'resolutionX', 'resolutionY'] as const) prefill.markEdited(field)
    await recovery.read('check', detailSignal)
    return
  }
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

function handleImageExceed(): void {
  ElMessage.warning('只能选择 1 个遥感影像文件。要换文件，请先移除原来的。')
}

function showFieldError(field: ImageFormField, message: string): false {
  formError.value = { field, message }
  imgForm.value?.scrollToField(field)
  return false
}

function errorFor(field: ImageFormField): string | undefined {
  if (field === 'imageFile' && missingCrs.value) return missingCrsMessage
  return formError.value?.field === field ? formError.value.message : undefined
}

function updatePrefillField<Field extends 'imageName' | 'captureDate' | 'resolutionX' | 'resolutionY'>(
  field: Field, value: ImageMetadata[Field],
): void {
  form.value[field] = value
  prefill.markEdited(field)
}

function updateRegionCode(value: string): void {
  form.value.regionCode = value
  selectedRegion.value = null
}

function selectRegion(item: ImageMetadataSuggestion): void {
  selectedRegion.value = { label: item.version === null ? null : item.label, version: item.version }
}

function setSeparateResolution(value: CheckboxValueType): void {
  prefill.markEdited('separateResolution')
  separateResolution.value = value === true
  if (separateResolution.value && !form.value.resolutionY) {
    form.value.resolutionY = form.value.resolutionX
  }
  if (formError.value?.field === 'resolutionX' || formError.value?.field === 'resolutionY') {
    formError.value = null
  }
}

function resolutionHelp(axis: 'x' | 'y'): string {
  const result = inspection.value
  if (result === null || result.status === 'reading') return ''
  const raw = result.status === 'ready' ? result.metadata.resolution : null
  if (!raw) return '未从文件读到可靠的像素大小。请填写大于 0 的米/像素数值，最多 4 位小数。'
  const source = `原图像素大小 ${raw[axis]} ${raw.unit}。`
  if (!raw.metres) return `${source}请核对后填写米/像素。`
  const suggestion = result.status === 'ready' ? result.suggestions?.[axis] : undefined
  if (!suggestion) return `${source}四舍五入到 4 位小数后为 0，请填写有效值。`
  if (Number(suggestion) !== raw[axis]) return `${source}建议值 ${suggestion} 米/像素。`
  return source
}

function validateResolution(field: 'resolutionX' | 'resolutionY', label: string): boolean {
  const value = form.value[field].trim()
  if (!value) return showFieldError(field, `请输入${label}。`)
  const numeric = Number(value)
  if (!resolutionPattern.test(value) || !Number.isFinite(numeric) || numeric <= 0) {
    return showFieldError(field, `请输入大于 0 的${label}数字，最多 4 位小数。`)
  }
  return true
}

function validateForm(): boolean {
  if (canSelectFile.value && invalidImageFile.value) return showFieldError('imageFile', imageFileTypeError)
  if (missingCrs.value) return showFieldError('imageFile', missingCrsMessage)
  const file = selectedImageFile.value
  if (file && [...file.name].length > 128) return showFieldError('imageFile', '影像文件名最多 128 个字符，请缩短文件名后重新选择。')
  if (!form.value.imageName.trim()) return showFieldError('imageName', '请输入影像名称。')
  for (const [field, label, limit] of metadataLengthLimits) {
    // 后端先按提交原文检查长度，再去掉首尾空格。
    if ([...form.value[field]].length > limit) {
      return showFieldError(field, `${label}最多 ${limit} 个字符，请缩短后再保存。`)
    }
  }
  if (!validateResolution('resolutionX', separateResolution.value ? '横向分辨率' : '分辨率')) return false
  if (separateResolution.value && !validateResolution('resolutionY', '纵向分辨率')) return false
  if (!form.value.captureDate) return showFieldError('captureDate', '请选择拍摄日期。')
  if (mustSelectFile.value && file === undefined) {
    if (resuming.value && draft.value !== null) {
      return showFieldError('imageFile', `请选择本次上传的原文件 ${draft.value.upload.fileName}。`)
    }
    return showFieldError('imageFile', '请选择一个 .tif 或 .tiff 影像文件。')
  }
  return true
}

async function checkSavedImage(page = 1): Promise<void> {
  if (verification.value === null || verification.value.status === 'loading') return
  const sequence = formLoadSequence
  const target = targetImageId.value
  const isCurrent = () => !signal.aborted && sequence === formLoadSequence && props.modelValue
  verification.value = { status: 'loading' }
  try {
    const options = { signal, silentError: true }
    const data = target === null
      ? await queryImages({ page, pageSize: checkPageSize, keyword: form.value.imageName.trim() }, options)
      : { items: [await getImageDetails(target, undefined, options)], total: 1 }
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

function selectReplacementAlternative(kind: 'create' | 'metadata'): void {
  const imageId = targetImageId.value
  if (isSubmitting.value || imageId === null) return
  replacementAlternative.value = kind === 'metadata' ? { kind, imageId } : { kind }
  // An existing replacement keeps its own upload number and can be checked via recovery.
  recovery.load(null)
  imageFileList.value = kind === 'metadata' ? [] : imageFileList.value.filter(file => file.raw !== undefined)
  replacementBlock.value = null
  formError.value = null
}

function blockReplacement(reason: ReplacementBlockReason, references: ImageReference[] = []): void {
  replacementBlock.value = { reason, references }
  if (reason !== 'reference') emit('refreshCatalog')
}

async function submit(automatic = false): Promise<void> {
  if (formSignal.aborted || isPreparing.value || isReading.value || isSubmitting.value || isCheckingUpload.value
    || verification.value !== null || !canSubmitUpload.value || offline.value || confirmingCancel.value) return
  formError.value = null
  if (!validateForm()) return
  replacementBlock.value = null
  const sequence = formLoadSequence
  const target = targetImageId.value
  const imageFile = selectedImageFile.value
  const controller = control.start(imageFile)
  const submissionSignal = AbortSignal.any([formSignal, controller.signal])
  const isCurrent = () => !submissionSignal.aborted && sequence === formLoadSequence && props.modelValue
  const onProgress = (value: ImageUploadProgress) => { if (isCurrent()) progress.value = value }
  const { regionCode, ...fields } = form.value
  const regionVersion = selectedRegion.value?.version
  const sameRegionCode = regionCode === originalRegion.value?.code
  const metadata = {
    ...fields,
    resolutionY: separateResolution.value ? form.value.resolutionY : form.value.resolutionX,
    ...(regionVersion == null ? {} : { regionVersion }),
  }
  isSubmitting.value = true
  progress.value = null
  const transferReceipts = recovery.trackTransfer()
  try {
    const input: EditImageInput = target === null ? { ...metadata, regionCode } : {
      ...metadata,
      ...(!sameRegionCode || regionVersion !== undefined ? { regionCode } : {}),
      // 显式改选同码的个人值时，提交空版本以清除原区划快照。
      ...(sameRegionCode && regionVersion === null ? { regionVersion: '' } : {}),
    }
    const options = {
      remember: recovery.remember, onProgress, signal: submissionSignal, originalRegionCode: originalRegion.value?.code,
      preparedHash,
      onReceipt: (value: ImageUploadSession) => { if (isCurrent()) transferReceipts.applyProgress(value) },
      continuePaused: !automatic && recoveryStatus.value === 'paused',
    }
    if (resuming.value && draft.value !== null) {
      const { receipt, savedByRequest } = await resumeImageUpload(draft.value, input, imageFile, options)
      if (isCurrent()) transferReceipts.applyResult(receipt, savedByRequest)
      return
    }
    if (imageFile) {
      let receipt: ImageUploadSession
      if (target === null) {
        receipt = await createImage({ ...metadata, regionCode, imageFile }, options)
      } else {
        const expected = draft.value?.upload.purpose === 'replace'
          ? draft.value.upload.targetImageVersion : editingImageVersion.value
        if (expected === undefined) throw new ImageReplacementVersionUnknown()
        const preview = await getImageMutationPreview(target, submissionSignal)
        if (!isCurrent()) return
        if (preview.image_version !== expected) {
          blockReplacement('version', preview.references)
          return
        }
        if (preview.references.length > 0) {
          blockReplacement('reference', preview.references)
          return
        }
        receipt = await replaceImage({ id: target, version: expected }, { ...input, imageFile }, options)
      }
      if (!isCurrent()) return
      transferReceipts.applyResult(receipt, true)
      if (receipt.status !== 'saved') return
    } else if (target !== null) {
      await editImage(target, input, onProgress, submissionSignal)
      if (!isCurrent()) return
    } else return
    ElMessage.success(imageFile ? `${target === null ? '影像上传成功' : '原图替换成功'}。${imageSavedNextSteps}` : '影像编辑成功')
    visible.value = false
  } catch (error) {
    if (!isCurrent()) return
    if (target !== null) {
      const conflict = readImageMutationConflict(error, target)
      if (conflict !== undefined) {
        blockReplacement(conflict.code === 'IMAGE_REFERENCED' ? 'reference' : 'version', conflict.preview.references)
        return
      }
      if (error instanceof ImageReplacementVersionUnknown) {
        blockReplacement('version')
        return
      }
    }
    if (control.recordNetworkFailure(error)) return
    if (error instanceof ImageUploadFileMismatch) {
      showFieldError('imageFile', error.message)
      return
    }
    const failure = getRequestError(error, `暂时无法保存影像，请稍后再点“${submitLabel.value}”。`, 'upload')
    if (failure.notified || failure.kind === 'cancelled') return
    if (target !== null && failure.status === 404 && (imageFile !== undefined || draft.value?.upload.purpose === 'replace')) {
      blockReplacement('missing')
      return
    }
    if (draft.value !== null && failure.data?.error_code === 'UPLOAD_NOT_OPEN') {
      await recovery.read('check', formSignal)
      return
    }
    const field = failure.data?.field === undefined ? undefined : formFields[failure.data.field]
    if (field !== undefined) {
      showFieldError(field === 'resolutionY' && !separateResolution.value ? 'resolutionX' : field, failure.message)
    } else if (draft.value !== null) {
      const unconfirmed = isWriteOutcomeUnconfirmed(failure) || failure.data?.error_code === 'RESOURCE_BUSY'
      if (unconfirmed && recoveryStatus.value === 'processing') return
      formError.value = { message: unconfirmed
        ? '暂时无法确认本次上传结果。已保留资料，请先查看上传状态。'
        : failure.message }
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
        formError.value = { message: `网络中断，上传未完成。资料和选中的文件都还在。网络恢复后，点“${submitLabel.value}”继续上传。` }
      } else {
        formError.value = { message: `${failure.message.replace(/[。！]$/, '')}。已保留资料和选中的文件。稍后可点“${submitLabel.value}”继续上传。` }
      }
    } else {
      formError.value = { message: failure.message }
    }
  } finally {
    control.finish(controller)
    if (sequence === formLoadSequence) {
      isSubmitting.value = false
      progress.value = null
    }
  }
}

watch(
  [() => props.modelValue, () => props.image, () => props.uploadDraft],
  ([isOpen, image, uploadDraft], _previous, onCleanup) => {
    if (!isOpen) return
    const detail = new AbortController()
    onCleanup(() => detail.abort())
    formSignal = AbortSignal.any([signal, detail.signal])
    void prepareForm(image, uploadDraft ?? null, formSignal)
  },
  { immediate: true },
)

watch([rawImageFile, () => props.modelValue], ([file, isOpen], _, onCleanup) => {
  if (formError.value?.field === 'imageFile') formError.value = null
  if (!isOpen || !file) {
    prefill.clearFile()
    return
  }
  invalidImageFile.value = !/\.tiff?$/iu.test(file.name)
  if (invalidImageFile.value) {
    imageFileList.value = imageFileList.value.filter(item => item.raw !== file)
    showFieldError('imageFile', imageFileTypeError)
    return
  }
  if (draft.value !== null) {
    for (const field of ['imageName', 'captureDate', 'resolutionX', 'resolutionY'] as const) prefill.markEdited(field)
  }
  void prefill.inspect(file)
  const existingUpload = resuming.value ? draft.value?.upload : undefined
  if (file.size === 0 || (existingUpload && (file.name !== existingUpload.fileName || file.size !== existingUpload.fileSize))) return
  const controller = new AbortController()
  const hashSignal = AbortSignal.any([formSignal, controller.signal])
  preparedHash = prepareImageUploadHash(file, existingUpload ?? newImageUploadHashLayout(), hashSignal)
  onCleanup(() => {
    controller.abort()
    preparedHash = undefined
  })
}, { flush: 'sync' })

async function readUploadStatus(): Promise<void> {
  formError.value = null
  await recovery.read('check', formSignal)
}

function confirmCancelUpload(): Promise<void> {
  confirmingCancel.value = false
  formError.value = null
  return control.cancel()
}
</script>

<template>
  <el-dialog
    v-model="visible"
    :title="dialogTitle"
    width="min(560px, calc(100vw - 24px))"
    align-center
    modal-class="image-upload-overlay"
    :close-on-click-modal="!closeLocked"
    :close-on-press-escape="!closeLocked"
    :show-close="!closeLocked"
    @closed="closeForm"
  >
    <section
      v-if="replacementBlock !== null"
      ref="replacement-notice"
      class="replacement-notice"
      tabindex="-1"
      aria-label="原图替换受阻"
    >
      <p
        role="alert"
        class="form-error"
      >
        {{ replacementBlockMessages[replacementBlock.reason] }}
      </p>
      <ImageReferences
        v-if="replacementBlock.references.length > 0"
        :references="replacementBlock.references"
      />
      <div class="dialog-footer">
        <el-button
          v-if="replacementBlock.reason === 'reference'"
          @click="selectReplacementAlternative('metadata')"
        >
          仅修改资料
        </el-button>
        <el-button @click="selectReplacementAlternative('create')">
          作为新影像上传
        </el-button>
      </div>
    </section>
    <el-form
      ref="imgForm"
      :model="form"
      :disabled="isPreparing || isSubmitting || isCheckingUpload || verification !== null || !canSubmitUpload"
      class="upload-form"
    >
      <el-form-item
        v-if="replacementAlternative?.kind !== 'metadata'"
        :label="!canSelectFile ? '本次上传影像' : targetImageId === null ? '遥感影像（必填）' : draft === null ? '替换原图（选填）' : '替换原图'"
        :label-width="formLabelWidth"
        class="upload-item"
        prop="imageFile"
        :error="errorFor('imageFile')"
      >
        <el-upload
          v-if="canSelectFile"
          v-model:file-list="imageFileList"
          class="upload-demo"
          action="#"
          :auto-upload="false"
          accept=".tif,.tiff"
          :on-preview="file => console.log('预览文件:', file.name)"
          :on-remove="removeFile"
          :limit="1"
          :on-exceed="handleImageExceed"
        >
          <el-button type="primary">
            选择 TIFF 影像
          </el-button>
        </el-upload>
        <div
          class="field-help"
          :role="isReading ? 'status' : undefined"
        >
          <template v-if="!canSelectFile">
            {{ draft?.upload.fileName }}
          </template>
          <template v-else-if="isReading">
            正在读取 TIFF 文件头，可以先填写资料。
          </template>
          <template v-else-if="inspection?.status === 'unreadable'">
            网页暂时无法读取文件头，请核对并填写资料。提交后服务器会检查原图。
          </template>
          <template v-else-if="!resuming && !isSubmitting && inspection !== null && !missingCrs">
            请核对下方资料，确认后才开始上传。
          </template>
          <template v-else-if="resuming && mustSelectFile && !selectedImageFile">
            如需继续上传，请重新选择原文件 {{ draft?.upload.fileName }}。
          </template>
          <template v-else-if="resuming">
            原上传文件 {{ draft?.upload.fileName }}。
          </template>
          <template v-else-if="targetImageId !== null && draft === null && inspection === null">
            只改资料时直接保存即可。需要替换原图时，先移除列表中的文件，再选择新文件。
          </template>
          <template v-else-if="inspection === null">
            请选择 1 个带坐标系和地理范围的 .tif 或 .tiff 影像文件。
          </template>
        </div>
      </el-form-item>
      <el-form-item
        label="影像名称（必填）"
        :label-width="formLabelWidth"
        prop="imageName"
        :error="errorFor('imageName')"
      >
        <el-input
          :model-value="form.imageName"
          autocomplete="off"
          placeholder="例如 南通市 2025 年影像"
          @update:model-value="updatePrefillField('imageName', $event)"
        />
        <div
          v-if="selectedImageFile"
          class="field-help"
        >
          建议名称来自文件名，可修改。
        </div>
      </el-form-item>
      <el-form-item
        :label="separateResolution ? '横向分辨率（必填）' : '分辨率（必填）'"
        :label-width="formLabelWidth"
        prop="resolutionX"
        :error="errorFor('resolutionX')"
      >
        <el-input
          :model-value="form.resolutionX"
          inputmode="decimal"
          autocomplete="off"
          :aria-label="separateResolution ? '横向分辨率（必填）' : '分辨率（必填）'"
          aria-describedby="image-resolution-x-help"
          @update:model-value="updatePrefillField('resolutionX', $event)"
        />
        <div
          id="image-resolution-x-help"
          class="field-help"
        >
          {{ resolutionHelp('x') || '米/像素，大于 0，最多 4 位小数。例如 0.8。' }}
        </div>
        <el-checkbox
          :model-value="separateResolution"
          @update:model-value="setSeparateResolution"
        >
          分别填写横向和纵向分辨率
        </el-checkbox>
      </el-form-item>
      <el-form-item
        v-if="separateResolution"
        label="纵向分辨率（必填）"
        :label-width="formLabelWidth"
        prop="resolutionY"
        :error="errorFor('resolutionY')"
      >
        <el-input
          :model-value="form.resolutionY"
          inputmode="decimal"
          autocomplete="off"
          aria-describedby="image-resolution-y-help"
          @update:model-value="updatePrefillField('resolutionY', $event)"
        />
        <div
          id="image-resolution-y-help"
          class="field-help"
        >
          {{ resolutionHelp('y') || '米/像素，大于 0，最多 4 位小数。例如 1.2。' }}
        </div>
      </el-form-item>
      <el-form-item
        label="拍摄日期（必填）"
        :label-width="formLabelWidth"
        prop="captureDate"
        :error="errorFor('captureDate')"
      >
        <el-date-picker
          :model-value="form.captureDate"
          type="date"
          value-format="YYYY-MM-DD"
          :value-on-clear="''"
          placeholder="请选择日期，例如 2025-06-15"
          @update:model-value="updatePrefillField('captureDate', $event)"
        />
        <div
          v-if="captureDateHelp"
          class="field-help"
        >
          {{ captureDateHelp }}
        </div>
      </el-form-item>
      <el-form-item
        label="卫星名称（选填）"
        :label-width="formLabelWidth"
        prop="satellite"
        :error="errorFor('satellite')"
      >
        <ImageMetadataInput
          v-if="modelValue"
          v-model="form.satellite"
          field="satellite"
          label="卫星名称（选填）"
          placeholder="搜索或填写，例如 高分二号"
          :signal="signal"
        />
      </el-form-item>
      <el-form-item
        label="影像类型（选填）"
        :label-width="formLabelWidth"
        prop="imageType"
        :error="errorFor('imageType')"
      >
        <ImageMetadataInput
          v-if="modelValue"
          v-model="form.imageType"
          field="imageType"
          label="影像类型（选填）"
          placeholder="搜索或填写，例如 多光谱"
          :signal="signal"
        />
      </el-form-item>
      <el-form-item
        label="区域代码（选填）"
        :label-width="formLabelWidth"
        prop="regionCode"
        :error="errorFor('regionCode')"
      >
        <ImageMetadataInput
          v-if="modelValue"
          :model-value="form.regionCode"
          field="regionCode"
          label="区域代码（选填）"
          placeholder="搜索区划名称或代码，也可填写项目代码"
          :signal="signal"
          :selected-label="selectedRegionLabel"
          @update:model-value="updateRegionCode"
          @select="selectRegion"
        />
      </el-form-item>
    </el-form>
    <ImageUploadProgressPanel
      :receipt="uploadReceipt"
      :progress="recoveryStatus === 'processing' ? null : progress"
    />
    <el-button
      v-if="replacementBlock === null && draft?.upload.purpose === 'replace' && recoveryStatus === 'expired' && !isSubmitting"
      @click="selectReplacementAlternative('create')"
    >
      作为新影像上传
    </el-button>
    <p
      v-if="transferNotice"
      role="status"
    >
      {{ transferNotice }}
    </p>
    <p
      v-if="draft !== null && (!isSubmitting || recoveryStatus === 'processing') && (recoveryStatus !== 'expired' || replacementBlock === null)"
      role="status"
    >
      {{ uploadStatusMessage }}
    </p>
    <p
      v-if="uploadCheckError"
      role="alert"
      class="form-error"
    >
      {{ uploadCheckError }}
    </p>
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
          <div>分辨率 {{ formatImageResolution(record) }}</div>
          <template v-if="targetImageId !== null">
            <div>
              卫星 {{ record.satellite || '未填写' }}
            </div>
            <div>
              影像类型 {{ record.image_type || '未填写' }} · 区域 {{ record.region_name ? `${record.region_name}（${record.region_code}）` : record.region_code || '未填写' }}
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
      <section
        v-if="confirmingCancel"
        class="cancel-upload"
        aria-label="取消上传确认"
      >
        <p>确定取消本次上传？服务器尚未接手时，已传分片会被清除，之后需要重新上传。</p>
        <div class="dialog-footer">
          <el-button @click="confirmingCancel = false">
            保留上传
          </el-button>
          <el-button
            type="danger"
            @click="confirmCancelUpload"
          >
            确认取消上传
          </el-button>
        </div>
      </section>
      <div class="dialog-footer">
        <el-button
          v-if="verification === null && canSubmitUpload && (!isSubmitting || draft === null)"
          type="primary"
          :loading="isSubmitting"
          :disabled="isPreparing || isReading || isCheckingUpload || offline || confirmingCancel || missingCrs || (resuming && mustSelectFile && !selectedImageFile)"
          @click="submit()"
        >
          {{ submitLabel }}
        </el-button>
        <el-button
          v-if="verification !== null"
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
          v-if="canPauseUpload"
          :disabled="isCheckingUpload || confirmingCancel"
          @click="control.pause"
        >
          暂停上传
        </el-button>
        <el-button
          v-if="canCancelUpload"
          :disabled="isCheckingUpload || confirmingCancel"
          @click="confirmingCancel = true"
        >
          取消本次上传
        </el-button>
        <el-button
          v-if="canCheckUpload"
          :disabled="isSubmitting || isCheckingUpload"
          @click="readUploadStatus"
        >
          查看上传状态
        </el-button>
        <el-button
          :disabled="closeLocked"
          @click="visible = false"
        >
          {{ verification === null && draft === null ? '取消' : '关闭' }}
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

.upload-demo {
  width: 100%;
}

.upload-item :deep(.el-upload) {
  width: 100%;
}

.upload-item :deep(.el-upload-list) {
  margin-top: 10px;
}

.field-help {
  width: 100%;
  margin-top: 4px;
  color: var(--el-text-color-secondary);
  font-size: 12px;
  line-height: 1.5;
}

.dialog-footer {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 10px;
}

.dialog-footer :deep(.el-button) {
  margin-left: 0;
}

.cancel-upload {
  margin-bottom: 16px;
  text-align: start;
}

.replacement-notice {
  margin-bottom: 12px;
  padding-bottom: 12px;
  border-bottom: 1px solid var(--el-border-color);
}

.replacement-notice .dialog-footer {
  margin-top: 10px;
}

:global(.image-upload-overlay .el-dialog) {
  display: flex;
  flex-direction: column;
  max-height: calc(100dvh - 24px);
}

:global(.image-upload-overlay .el-dialog__body) {
  padding-top: 12px;
  padding-bottom: 10px;
  min-height: 0;
  overflow-y: auto;
}
</style>
