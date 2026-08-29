<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { Pointer } from '@element-plus/icons-vue'
import { ElMessage } from 'element-plus'
import { getImageList, getImageDetails } from '@/api/images'
import type { ImageRecord } from '@/types/image'

withDefaults(defineProps<{
  isIdentifying?: boolean
  hasResult?: boolean
}>(), {
  isIdentifying: false,
  hasResult: false,
})

// ===================== 静态页面搭建 =====================
// 下拉选择框的值
const selectedId = ref<number | ''>('')
// 下拉选择框的选项
const options = ref<Array<{ label: string; value: number }>>([])
// 保存选中的影像
const selectedImage = ref<ImageRecord | null>(null)
// 获取影像列表
async function fetchImageList() {
  try {
    const response = await getImageList()
    options.value = response.data.data.items.map(item => {
      return {
        label: item.image_name,
        value: item.id
      }
    })
  } catch {
    ElMessage.error('获取影像列表失败')
  }
}
onMounted(() => {
  fetchImageList()
})

// ===================== 点击 select 加载对应影像 =====================
const emit = defineEmits<{
  selectImage: [image: ImageRecord | null]
  identify: [image: ImageRecord | null]
  'clear-result': []
}>()
async function handleChange(id: number | '') {
  if (!id && id !== 0) {
    return
  }
  try {
    const response = await getImageDetails(id)
    const currentImage = response.data.data
    selectedImage.value = currentImage
    emit('selectImage', currentImage)
  } catch {
    ElMessage.error('获取影像详情失败')
  }
}
// ===================== 清除 select 选择的影像 =====================
function removeImage() {
  selectedImage.value = null
  emit('selectImage', null)
}
// ===================== 地物识别按钮点击事件 =====================
function identify() {
  emit('identify', selectedImage.value)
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
      <el-select
        v-model="selectedId"
        clearable
        placeholder="请选择影像"
        style="width: 240px"
        @change="handleChange"
        @clear="removeImage"
      >
        <el-option
          v-for="item in options"
          :key="item.value"
          :label="item.label"
          :value="item.value"
        />
      </el-select>
      <template #footer>
        <el-button
          type="primary"
          :icon="Pointer"
          :loading="isIdentifying"
          @click="identify"
        >
          地物识别
        </el-button>
        <el-button
          v-if="hasResult"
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
</style>
