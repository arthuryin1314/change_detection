export interface ApiResponse<T = null> {
  code: number
  message: string
  data: T
}

export interface PaginationParams {
  page?: number
  pageSize?: number
}

export interface PaginatedData<T> {
  items: T[]
  total: number
  page: number
}
