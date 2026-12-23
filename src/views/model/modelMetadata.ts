interface ModelMetadataDraft {
  name: string
  description: string
  tags: string
}

type ModelMetadataValidation =
  | { valid: true; metadata: { model_name: string; description: string; tags: string[] } }
  | { valid: false; field: 'model_name' | 'description' | 'tags'; error: string }

export function normalizeModelMetadata(draft: ModelMetadataDraft): ModelMetadataValidation {
  const name = draft.name.trim()
  if (name.length < 2 || name.length > 40) {
    return { valid: false, field: 'model_name', error: '模型名称长度为 2 到 40 个字符' }
  }
  if (draft.description.length > 200) return { valid: false, field: 'description', error: '描述不超过 200 字' }
  const tags = [...new Set(draft.tags.split(/[,，]/).map(tag => tag.trim()).filter(tag => tag.length > 0))]
  if (tags.length > 20) return { valid: false, field: 'tags', error: '最多 20 个标签，请减少一些标签' }
  if (tags.some(tag => tag.length > 40)) return { valid: false, field: 'tags', error: '每个标签不超过 40 字，请缩短过长的标签' }
  return { valid: true, metadata: { model_name: name, description: draft.description, tags } }
}
