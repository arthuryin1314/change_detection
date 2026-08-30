<script setup lang="ts">
import { computed } from 'vue'
import { Pointer } from '@element-plus/icons-vue'
import type { ImageRecord } from '@/types/image'
import type { ModelRecord } from '@/types/model'

const props = defineProps<{
  images: ImageRecord[]
  models: ModelRecord[]
  selectedImageId: number | null
  selectedModelId: number | null
  isIdentifying: boolean
  hasResult: boolean
}>()

const emit = defineEmits<{
  'select-image': [imageId: number | null]
  'select-model': [modelId: number | null]
  identify: []
  'clear-result': []
}>()

const canIdentify = computed(() => (
  props.selectedImageId !== null
  && props.selectedModelId !== null
  && !props.isIdentifying
))

function handleImageChange(imageId: number | null) {
  emit('select-image', imageId)
}

function handleModelChange(modelId: number | null) {
  emit('select-model', modelId)
}

function clearImage() {
  emit('select-image', null)
}

function clearModel() {
  emit('select-model', null)
}

function identify() {
  emit('identify')
}
</script>
<template>
  <div class="control-panel">
    <el-card class="control-panel-card">
      <template #header>
        <div class="card-header">
          <span>操作面板</span>
        </div>
      </template>
      <div class="select-list">
        <el-select
          :model-value="props.selectedImageId"
          clearable
          placeholder="请选择影像"
          style="width: 240px"
          @change="handleImageChange"
          @clear="clearImage"
        >
          <el-option
            v-for="item in props.images"
            :key="item.id"
            :label="item.image_name"
            :value="item.id"
          />
        </el-select>
        <el-select
          :model-value="props.selectedModelId"
          clearable
          placeholder="请选择模型"
          style="width: 240px"
          @change="handleModelChange"
          @clear="clearModel"
        >
          <el-option
            v-for="item in props.models"
            :key="item.id"
            :label="item.model_name"
            :value="item.id"
          />
        </el-select>
      </div>
      <template #footer>
        <el-button
          type="primary"
          :icon="Pointer"
          :loading="props.isIdentifying"
          :disabled="!canIdentify"
          @click="identify"
        >
          地物识别
        </el-button>
        <el-button
          v-if="props.hasResult"
          @click="emit('clear-result')"
        >
          清除结果
        </el-button>
      </template>
    </el-card>
  </div>
</template>
<style scoped>
.control-panel {
    position: absolute;
    top: 60px;
    left: 12px;
    z-index: 10;
}

.control-panel-card {
    width: 320px;
}

.select-list {
    display: flex;
    flex-direction: column;
    gap: 12px;
}
</style>
