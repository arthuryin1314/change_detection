import { computed, reactive, shallowReactive, shallowRef } from 'vue'
import type { ModelRecord } from '@/types/model'

export interface ModelAssetEditorAdapter {
  create(data: FormData): Promise<void>
  update(id: number, data: FormData): Promise<void>
}

export interface ModelAssetDraft {
  model_name: string
  model_type: string
  framework: string
  description: string
}

export interface ModelAssetEditorOptions {
  adapter: ModelAssetEditorAdapter
}

export type AssetSlotName = 'weight' | 'model_file'
export type ModelAssetEditorMode = 'create' | 'edit'

export interface AssetSlotState {
  currentName: string
  file: File | null
  error: string
}

export const WEIGHT_FILE_EXTENSIONS = ['.pth', '.pt', '.h5', '.onnx', '.pdparams'] as const
export const MODEL_FILE_EXTENSIONS = ['.py', '.zip'] as const
export const WEIGHT_FILE_ACCEPT = WEIGHT_FILE_EXTENSIONS.join(',')
export const MODEL_FILE_ACCEPT = MODEL_FILE_EXTENSIONS.join(',')
export const MAX_WEIGHT_FILE_SIZE = 1024 ** 3
export const MAX_MODEL_FILE_SIZE = 100 * 1024 ** 2
export const MODEL_TYPE_OPTIONS = [
  { label: '地物识别', value: 'semantic_segmentation' },
  { label: '变化检测', value: 'change_detection' },
  { label: '目标提取', value: 'target_extraction' },
] as const
export const FRAMEWORK_OPTIONS = ['PyTorch', 'TensorFlow', 'PaddlePaddle', 'ONNX'] as const

export function createModelAssetEditor(options: ModelAssetEditorOptions) {
  const draft = reactive<ModelAssetDraft>({
    model_name: '',
    model_type: '',
    framework: '',
    description: '',
  })

  const editingModelId = shallowRef<number | null>(null)
  const mode = computed<ModelAssetEditorMode>(() => (
    editingModelId.value === null ? 'create' : 'edit'
  ))
  const isSubmitting = shallowRef(false)
  const error = shallowRef<string | null>(null)
  const weight = shallowReactive<AssetSlotState>({
    currentName: '',
    file: null,
    error: '',
  })
  const modelFile = shallowReactive<AssetSlotState>({
    currentName: '',
    file: null,
    error: '',
  })
  const errors = reactive<Record<string, string>>({})

  function reset(): void {
    editingModelId.value = null
    draft.model_name = ''
    draft.model_type = ''
    draft.framework = ''
    draft.description = ''
    weight.currentName = ''
    modelFile.currentName = ''
    weight.file = null
    modelFile.file = null
    weight.error = ''
    modelFile.error = ''
    clearErrors()
    error.value = null
  }

  function open(model: ModelRecord | null): void {
    reset()
    editingModelId.value = model === null ? null : model.id
    draft.model_name = model === null ? '' : model.model_name
    draft.model_type = model === null ? '' : model.model_type
    draft.framework = model === null ? '' : model.framework
    draft.description = model === null || model.description === null ? '' : model.description
    weight.currentName = model === null ? '' : model.weight
    modelFile.currentName = model === null ? '' : model.model_file
  }

  function clearErrors(): void {
    Object.keys(errors).forEach(key => delete errors[key])
  }

  function validate(): boolean {
    clearErrors()
    let valid = true
    if (draft.model_name.length < 2 || draft.model_name.length > 40) {
      errors.model_name = '模型名称长度为 2 到 40 个字符'
      valid = false
    }
    if (!MODEL_TYPE_OPTIONS.some(option => option.value === draft.model_type)) {
      errors.model_type = '请选择有效的模型类型'
      valid = false
    }
    if (!FRAMEWORK_OPTIONS.includes(draft.framework as typeof FRAMEWORK_OPTIONS[number])) {
      errors.framework = '请选择有效的模型框架'
      valid = false
    }
    if (mode.value === 'create' && (draft.description.length < 5 || draft.description.length > 200)) {
      errors.description = '模型描述长度为 5 到 200 个字符'
      valid = false
    }
    if (mode.value === 'edit' && draft.description.length > 200) {
      errors.description = '模型描述不超过 200 个字符'
      valid = false
    }
    if (mode.value === 'create' && weight.file === null) {
      errors.weight = '请上传模型权重'
      valid = false
    }
    if (mode.value === 'create' && modelFile.file === null) {
      errors.model_file = '请上传模型文件'
      valid = false
    }
    if (weight.error) {
      errors.weight = weight.error
      valid = false
    }
    if (modelFile.error) {
      errors.model_file = modelFile.error
      valid = false
    }
    return valid
  }

  function selectFile(slot: AssetSlotName, file: File): boolean {
    const target = slot === 'weight' ? weight : modelFile
    const suffix = file.name.slice(file.name.lastIndexOf('.')).toLowerCase()
    const validExtension = slot === 'weight'
      ? WEIGHT_FILE_EXTENSIONS.includes(suffix as typeof WEIGHT_FILE_EXTENSIONS[number])
      : MODEL_FILE_EXTENSIONS.includes(suffix as typeof MODEL_FILE_EXTENSIONS[number])
    if (!validExtension) {
      target.file = null
      target.error = slot === 'weight'
        ? '模型权重仅支持 .pth、.pt、.h5、.onnx、.pdparams 文件'
        : '模型文件仅支持 .py、.zip 文件'
      return false
    }

    const validSize = slot === 'weight'
      ? file.size <= MAX_WEIGHT_FILE_SIZE
      : file.size <= MAX_MODEL_FILE_SIZE
    if (!validSize) {
      target.file = null
      target.error = slot === 'weight'
        ? '模型权重文件大小不能超过 1 GB'
        : '模型文件大小不能超过 100 MB'
      return false
    }

    target.file = file
    target.error = ''
    error.value = null
    return true
  }

  function clearFile(slot: AssetSlotName): void {
    const target = slot === 'weight' ? weight : modelFile
    target.file = null
    target.error = ''
  }

  function toFormData(): FormData {
    const data = new FormData()
    data.append('model_name', draft.model_name)
    data.append('model_type', draft.model_type)
    data.append('framework', draft.framework)
    data.append('description', draft.description)
    if (weight.file !== null) data.append('weight', weight.file)
    if (modelFile.file !== null) data.append('model_file', modelFile.file)
    return data
  }

  async function submit(): Promise<boolean> {
    if (isSubmitting.value) return false
    error.value = null
    if (!validate()) return false
    const data = toFormData()
    isSubmitting.value = true
    try {
      const modelId = editingModelId.value
      if (modelId === null) {
        await options.adapter.create(data)
        return true
      }
      await options.adapter.update(modelId, data)
      return true
    } catch (cause: unknown) {
      error.value = cause instanceof Error ? cause.message : '保存失败'
      throw cause
    } finally {
      isSubmitting.value = false
    }
  }

  function close(): boolean {
    if (isSubmitting.value) return false
    reset()
    return true
  }

  return {
    draft,
    mode,
    isSubmitting,
    error,
    weight,
    modelFile,
    open,
    close,
    selectFile,
    clearFile,
    errors,
    validate,
    submit,
  }
}
