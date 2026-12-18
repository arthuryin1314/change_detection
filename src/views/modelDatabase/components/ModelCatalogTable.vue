<script setup lang="ts">
import type { ModelBusiness, ModelRecord, ModelVersionStatus } from '@/types/model/catalog'

defineProps<{ items: ModelRecord[]; canManage: boolean; deletingId: number | null }>()
const emit = defineEmits<{ edit: [model: ModelRecord]; upload: [model: ModelRecord]; versions: [model: ModelRecord]; delete: [model: ModelRecord] }>()
const statusLabels: Record<ModelVersionStatus, string> = {
  UPLOADING: '已接收，待构建', BUILDING: '构建中', VALIDATING: '验证中', AVAILABLE: '技术可用',
  BUILD_FAILED: '构建失败', VALIDATION_FAILED: '验证失败', OFFLINE: '已下线',
}

const businessLabels: Record<ModelBusiness, string> = {
  'land-cover': '可用于地物识别',
  'binary-change': '可用于二值变化检测',
}

function businessCapabilitiesLabel(capabilities: ModelBusiness[]): string {
  return capabilities.length === 0 ? '暂不可调用' : capabilities.map(item => businessLabels[item]).join('、')
}
</script>

<template>
  <el-table
    :data="items"
    empty-text="暂无模型"
    style="width: 100%"
  >
    <el-table-column
      label="模型名称"
      min-width="160"
      fixed="left"
    >
      <template #default="{ row }">
        <strong>{{ row.model_name }}</strong>
        <div class="model-tags">
          <el-tag
            v-for="tag in row.tags"
            :key="tag"
            size="small"
            type="info"
          >
            {{ tag }}
          </el-tag>
        </div>
      </template>
    </el-table-column>
    <el-table-column
      label="模型类型"
      width="110"
    >
      <template #default="{ row }">
        {{ row.model_type === 'land-cover' ? '地物识别' : '变化检测' }}
      </template>
    </el-table-column>
    <el-table-column
      label="版本与状态"
      min-width="150"
    >
      <template #default="{ row }">
        <template v-if="row.version !== null">
          <div>{{ row.version.version }} · {{ row.version.framework }}</div>
          <el-tag size="small">
            {{ statusLabels[row.version.status as ModelVersionStatus] }}
          </el-tag>
          <small>{{ row.production_version_id === null ? '未设置生产版本' : '当前生产版本' }}</small>
        </template>
        <span v-else>未上传版本</span>
      </template>
    </el-table-column>
    <el-table-column
      label="输入说明"
      min-width="180"
    >
      <template #default="{ row }">
        <template v-if="row.version !== null">
          <div>{{ row.version.input_description }}</div>
          <small>波段：{{ row.version.input_bands.length === 0 ? '未声明' : row.version.input_bands.join('、') }}</small>
        </template>
        <span v-else>未声明</span>
      </template>
    </el-table-column>
    <el-table-column
      label="资源需求"
      min-width="150"
    >
      <template #default="{ row }">
        <template v-if="row.version !== null">
          <div>CPU：{{ row.version.resource_requirements.cpu_cores === null ? '未声明' : row.version.resource_requirements.cpu_cores + ' 核' }}</div>
          <div>内存：{{ row.version.resource_requirements.memory_mb === null ? '未声明' : row.version.resource_requirements.memory_mb + ' MB' }}</div>
          <div>GPU：{{ row.version.resource_requirements.gpu_count === null ? '未声明' : row.version.resource_requirements.gpu_count + ' 张' }}</div>
        </template>
        <span v-else>未声明</span>
      </template>
    </el-table-column>
    <el-table-column
      label="业务能力"
      min-width="130"
    >
      <template #default="{ row }">
        {{ businessCapabilitiesLabel(row.business_capabilities) }}
      </template>
    </el-table-column>
    <el-table-column
      prop="description"
      label="描述"
      min-width="180"
      show-overflow-tooltip
    />
    <el-table-column
      label="版本记录"
      width="110"
    >
      <template #default="{ row }">
        <el-button
          size="small"
          @click="emit('versions', row)"
        >
          版本状态
        </el-button>
      </template>
    </el-table-column>
    <el-table-column
      v-if="canManage"
      label="目录管理"
      width="280"
      fixed="right"
    >
      <template #default="{ row }">
        <el-button
          size="small"
          @click="emit('edit', row)"
        >
          编辑
        </el-button>
        <el-button
          size="small"
          @click="emit('upload', row)"
        >
          追加版本
        </el-button>
        <el-button
          size="small"
          type="danger"
          :loading="deletingId === row.id"
          :disabled="deletingId !== null"
          @click="emit('delete', row)"
        >
          删除模型
        </el-button>
      </template>
    </el-table-column>
  </el-table>
</template>

<style scoped>
.model-tags { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 6px; }
small { display: block; color: #667085; margin-top: 4px; }
</style>
