import type { ModelRecord, ModelVersionSummary } from './catalog'

export type ProductionModel = ModelRecord & { version: ModelVersionSummary }

export type ProductionCatalog = { models: ProductionModel[] } & (
  | { status: 'idle' | 'loading' | 'ready' }
  | { status: 'error'; error: unknown }
)

export interface ResultModelVersion {
  id: number | null
  name: string | null
  version_id: number | null
  version: string | null
  status: 'CURRENT' | 'RETAINED' | 'OFFLINE' | 'UNAVAILABLE' | 'MISSING' | 'LEGACY_UNVERIFIED'
}
