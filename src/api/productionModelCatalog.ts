import type { ModelBusiness, ModelListData, ModelListParams, ModelRecord, ModelVersionSummary } from '@/types/model'

export type ProductionModel = ModelRecord & { version: ModelVersionSummary }

export async function getProductionModels(
  business: ModelBusiness,
  getModelList: (params: ModelListParams) => Promise<ModelListData>,
  isCurrent: () => boolean,
): Promise<ProductionModel[]> {
  const pageSize = 100
  const models: ProductionModel[] = []
  const filters: Pick<ModelListParams, 'business' | 'modelType'> = { business }
  if (business === 'land-cover') filters.modelType = 'land-cover'

  for (let page = 1; ; page += 1) {
    const result = await getModelList({ page, pageSize, ...filters })
    if (!isCurrent()) return []

    models.push(...result.items.filter((model): model is ProductionModel => (
      model.version !== null
      && model.business_capabilities.includes(business)
      && (filters.modelType === undefined || model.model_type === filters.modelType)
    )))
    if (page * result.pageSize >= result.total) return models
  }
}
