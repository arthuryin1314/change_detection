interface ModelMetadataDraft {
  name: string
  description: string
  tags: string
}

export type ModelMetadataField = 'model_name' | 'description' | 'tags'

export const modelMetadataLimits = { nameMin: 2, nameMax: 40, descriptionMax: 200, tagsMax: 20, tagMax: 40 }

type ModelMetadataValidation =
  | { valid: true; metadata: { model_name: string; description: string; tags: string[] } }
  | { valid: false; field: ModelMetadataField; error: string }

export function normalizeModelMetadata(draft: ModelMetadataDraft): ModelMetadataValidation {
  const name = draft.name.trim()
  const nameLength = [...name].length
  const { nameMin, nameMax, descriptionMax, tagsMax, tagMax } = modelMetadataLimits
  if (nameLength < nameMin || nameLength > nameMax) {
    return { valid: false, field: 'model_name', error: `模型名称长度为 ${nameMin} 到 ${nameMax} 个字符` }
  }
  if ([...draft.description].length > descriptionMax) {
    return { valid: false, field: 'description', error: `描述不超过 ${descriptionMax} 字` }
  }
  const tags = [...new Set(draft.tags.split(/[,，]/).map(tag => tag.trim()).filter(tag => tag.length > 0))]
  if (tags.length > tagsMax) return { valid: false, field: 'tags', error: `最多 ${tagsMax} 个标签，请减少一些标签` }
  if (tags.some(tag => [...tag].length > tagMax)) return { valid: false, field: 'tags', error: `每个标签不超过 ${tagMax} 字，请缩短过长的标签` }
  return { valid: true, metadata: { model_name: name, description: draft.description, tags } }
}
