interface ModelMetadataDraft {
  name: string
  description: string
  tags: string
}

type ModelMetadataValidation =
  | { valid: true; metadata: { model_name: string; description: string; tags: string[] } }
  | { valid: false; error: string }

export function normalizeModelMetadata(draft: ModelMetadataDraft): ModelMetadataValidation {
  const name = draft.name.trim()
  if (name.length < 2 || name.length > 40) {
    return { valid: false, error: '模型名称长度为 2 到 40 个字符' }
  }
  const tags = [...new Set(draft.tags.split(/[,，]/).map(tag => tag.trim()).filter(tag => tag.length > 0))]
  if (draft.description.length > 200 || tags.length > 20 || tags.some(tag => tag.length > 40)) {
    return { valid: false, error: '描述不超过 200 字；最多 20 个标签，每个标签不超过 40 字' }
  }
  return { valid: true, metadata: { model_name: name, description: draft.description, tags } }
}
