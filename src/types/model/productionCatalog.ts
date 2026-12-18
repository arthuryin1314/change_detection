import type { ModelRecord, ModelVersionSummary } from './catalog'

export type ProductionModel = ModelRecord & { version: ModelVersionSummary }
