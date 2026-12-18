import type { ModelRecord, ModelVersionSummary } from './catalog'

export type ProductionModel = ModelRecord & { version: ModelVersionSummary }

export type ProductionCatalog = { models: ProductionModel[] } & (
  | { status: 'idle' | 'loading' | 'ready' }
  | { status: 'error'; error: unknown }
)
