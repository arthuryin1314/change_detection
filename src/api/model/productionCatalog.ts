import { getModelList } from './catalog'
import type { ModelBusiness, ModelListParams } from '@/types/model/catalog'
import type { ProductionModel } from '@/types/model/productionCatalog'

export async function getProductionModels(
  business: ModelBusiness,
  isCurrent: () => boolean,
): Promise<ProductionModel[]> {
  const pageSize = 100
  const models: ProductionModel[] = []
  const filters: Pick<ModelListParams, 'business' | 'modelType'> = { business }
  if (business === 'land-cover') filters.modelType = 'land-cover'
  const modelType = business === 'land-cover' ? 'land-cover' : 'change-detection'

  for (let page = 1; ; page += 1) {
    const result = await getModelList({ page, pageSize, ...filters })
    if (!isCurrent()) return []

    models.push(...result.items.filter((model): model is ProductionModel => (
      model.availability === 'AVAILABLE'
      && model.version !== null
      && model.production_version_id === model.version.id
      && model.version.status === 'AVAILABLE'
      && model.business_capabilities.includes(business)
      && model.model_type === modelType
    )))
    if (page * result.pageSize >= result.total) return models
  }
}
