import type { PaginatedData, PaginationParams } from './common'

export interface ModelRecord {
  id: number
  model_name: string
  model_type: string
  framework: string
  weight: string
  model_file: string
  description: string | null
  update_date: string | null
}

export interface ModelListParams extends PaginationParams {
  keyword?: string
  modelType?: string
  framework?: string
}

export interface ModelListData extends PaginatedData<ModelRecord> {
  pageSize: number
}
