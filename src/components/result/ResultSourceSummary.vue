<script setup lang="ts">
import { computed } from 'vue'
import type { ResultSourceSnapshot } from '@/types/identification/results'
import { formatImageResolution } from '@/utils/image/resolution'

const props = defineProps<{
  title: string
  source: ResultSourceSnapshot | null | undefined
  imageId: number | null
  imageVersion: string
  modelVersion?: string
  pipelineVersion?: string
  schemeVersion?: string
}>()

const emit = defineEmits<{
  openImage: [imageId: number, expectedSha256: string]
}>()

function sourceName(value: string | null): string {
  return value === null ? '未记录名称' : value
}

const resolvedImageId = computed(() => (
  props.source === null || props.source === undefined
    ? props.imageId
    : props.source.image.id
))
</script>

<template>
  <section class="source-summary">
    <h3>{{ title }}</h3>
    <dl v-if="source != null">
      <div>
        <dt>影像</dt>
        <dd>{{ sourceName(source.image.name) }}</dd>
      </div>
      <div>
        <dt>影像编号</dt>
        <dd>{{ source.image.id }}</dd>
      </div>
      <div>
        <dt>拍摄日期</dt>
        <dd>{{ source.image.capture_date ?? '未记录' }}</dd>
      </div>
      <div v-if="source.image.satellite != null">
        <dt>卫星</dt>
        <dd>{{ source.image.satellite }}</dd>
      </div>
      <div>
        <dt>影像分辨率</dt>
        <dd>{{ formatImageResolution(source.image) }}</dd>
      </div>
      <div>
        <dt>模型</dt>
        <dd>{{ sourceName(source.model.name) }}</dd>
      </div>
      <div v-if="source.model.version !== undefined">
        <dt>当时使用的版本</dt>
        <dd>{{ source.model.version }}</dd>
      </div>
    </dl>
    <p v-else>
      未记录名称
    </p>
    <el-button
      v-if="resolvedImageId !== null"
      class="open-image"
      text
      type="primary"
      @click="emit('openImage', resolvedImageId, imageVersion)"
    >
      打开源影像
    </el-button>
    <details class="technical-details">
      <summary>技术详情（供排查问题使用）</summary>
      <dl class="version-list">
        <div v-if="source == null && resolvedImageId !== null">
          <dt>影像编号</dt>
          <dd>{{ resolvedImageId }}</dd>
        </div>
        <template v-if="source !== null && source !== undefined">
          <div>
            <dt>模型 ID</dt>
            <dd>{{ source.model.id }}</dd>
          </div>
          <div v-if="source.model.version_id !== undefined">
            <dt>版本 ID</dt>
            <dd>{{ source.model.version_id }}</dd>
          </div>
          <div v-if="source.model.image_digest !== undefined">
            <dt>镜像摘要</dt>
            <dd>{{ source.model.image_digest }}</dd>
          </div>
          <div v-if="source.model.code_config_sha256 !== undefined">
            <dt>代码／配置哈希</dt>
            <dd>{{ source.model.code_config_sha256 }}</dd>
          </div>
        </template>
        <div>
          <dt>影像内容版本</dt>
          <dd>{{ imageVersion }}</dd>
        </div>
        <div v-if="modelVersion !== undefined">
          <dt>模型权重版本</dt>
          <dd>{{ modelVersion }}</dd>
        </div>
        <div v-if="pipelineVersion !== undefined">
          <dt>推理流水线</dt>
          <dd>{{ pipelineVersion }}</dd>
        </div>
        <div v-if="schemeVersion !== undefined">
          <dt>分类方案</dt>
          <dd>{{ schemeVersion }}</dd>
        </div>
      </dl>
    </details>
  </section>
</template>

<style scoped>
.source-summary {
  padding: 16px;
  border: 1px solid #e5eaf1;
  border-radius: 12px;
  background: #f8fafc;
}

h3,
dl,
dd,
p {
  margin: 0;
}

h3 {
  color: #172033;
  font-size: 15px;
}

dl {
  display: grid;
  margin-top: 12px;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
}

.version-list {
  padding-top: 12px;
  border-top: 1px solid #e5eaf1;
  grid-template-columns: 1fr;
}

.technical-details {
  margin-top: 12px;
}

.technical-details summary {
  color: #2563eb;
  cursor: pointer;
  font-size: 13px;
}

.version-list dd {
  font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
  font-size: 12px;
}

dt,
p {
  color: #667085;
  font-size: 12px;
}

dd {
  margin-top: 3px;
  color: #344054;
  font-weight: 700;
  overflow-wrap: anywhere;
}

.open-image {
  height: auto;
  margin-top: 5px;
  padding: 0;
}

p {
  margin-top: 12px;
}
</style>
