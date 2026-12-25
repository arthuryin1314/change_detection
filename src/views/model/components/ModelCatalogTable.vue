<script setup lang="ts">
import type { ModelBusiness, ModelRecord, ModelValidationStatus } from '@/types/model/catalog'
import ModelInputRequirements from '@/components/model/ModelInputRequirements.vue'
import { usageStatusLabel, validationStatusLabel } from '../modelVersionStatus'

defineProps<{ items: ModelRecord[]; canManage: boolean; deletingId: number | null; editDisabled: boolean }>()
const emit = defineEmits<{ edit: [model: ModelRecord]; upload: [model: ModelRecord]; versions: [model: ModelRecord]; delete: [model: ModelRecord] }>()

const businessLabels: Record<ModelBusiness, string> = {
  'land-cover': '可用于地物识别',
  'binary-change': '可用于二值变化检测',
}

function businessCapabilitiesLabel(capabilities: ModelBusiness[]): string {
  return capabilities.length === 0 ? '暂时不能用于识别或检测' : capabilities.map(item => businessLabels[item]).join('、')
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
          <div>
            {{ row.version.version }}<template v-if="canManage && 'framework' in row.version">
              · {{ row.version.framework }}
            </template>
          </div>
          <small v-if="canManage && 'usage_status' in row.version">
            {{ validationStatusLabel[row.version.validation_status as ModelValidationStatus] }} · {{ usageStatusLabel(row.version) }}
          </small>
        </template>
        <div v-else>
          {{ canManage ? '未上传版本' : '暂无当前版本' }}
        </div>
        <el-tag
          size="small"
          :type="row.availability === 'AVAILABLE' ? 'success' : 'info'"
        >
          {{ row.availability === 'AVAILABLE' ? '新任务可用' : '暂不可用' }}
        </el-tag>
      </template>
    </el-table-column>
    <el-table-column
      label="输入说明"
      min-width="180"
    >
      <template #default="{ row }">
        <ModelInputRequirements
          v-if="row.version !== null"
          :version="row.version"
        />
        <span v-else>暂无版本，无法查看输入要求</span>
      </template>
    </el-table-column>
    <el-table-column
      label="资源需求"
      min-width="150"
    >
      <template #default="{ row }">
        <template v-if="row.version !== null">
          <div v-if="row.version.resource_requirements.cpu_cores !== null">
            CPU {{ row.version.resource_requirements.cpu_cores }} 核
          </div>
          <div v-if="row.version.resource_requirements.memory_mb !== null">
            内存 {{ row.version.resource_requirements.memory_mb }} MB
          </div>
          <div v-if="row.version.resource_requirements.gpu_count !== null">
            GPU {{ row.version.resource_requirements.gpu_count }} 张
          </div>
          <span v-if="row.version.resource_requirements.cpu_cores === null && row.version.resource_requirements.memory_mb === null && row.version.resource_requirements.gpu_count === null">
            模型包未说明所需资源
          </span>
        </template>
        <span v-else>暂无版本，无法查看资源要求</span>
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
          :disabled="editDisabled"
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
.model-tags {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  margin-top: 6px;
}

small {
  display: block;
  color: #667085;
  margin-top: 4px;
}
</style>
