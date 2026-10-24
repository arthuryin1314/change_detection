import type { PaginatedData, PaginationParams } from './common'

export type ModelType = 'land-cover' | 'change-detection'
export type ModelVersionStatus = 'UPLOADING' | 'BUILDING' | 'VALIDATING' | 'AVAILABLE' | 'BUILD_FAILED' | 'VALIDATION_FAILED' | 'OFFLINE'

export interface ModelVersionSummary {
  id: number
  version: string
  status: ModelVersionStatus
  framework: string
  input_description: string
  input_bands: number[]
  resource_requirements: {
    cpu_cores: number | null
    memory_mb: number | null
    gpu_count: number | null
  }
}

export interface ModelRecord {
  id: number
  model_name: string
  model_type: ModelType
  description: string | null
  tags: string[]
  production_version_id: number | null
  version: ModelVersionSummary | null
  business_capabilities: Array<'land-cover'>
  updated_at: string
}

export interface ModelMetadataUpdate {
  model_name: string
  description: string | null
  tags: string[]
}

export interface ModelListParams extends PaginationParams {
  keyword?: string
  modelType?: ModelType
}

export interface ModelListData extends PaginatedData<ModelRecord> {
  pageSize: number
  can_manage: boolean
}

export interface ModelUploadResult {
  model_id: number
  version_id: number
  version: string
  status: 'UPLOADING'
}
