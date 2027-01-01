<script setup lang="ts">
import { computed } from 'vue'
import { Pointer } from '@element-plus/icons-vue'
import ModelInputRequirements from '@/components/model/ModelInputRequirements.vue'
import TaskAdmissionNotice from '@/components/result/TaskAdmissionNotice.vue'
import TaskExecutionActions from '@/components/task/TaskExecutionActions.vue'
import type { ProductionModel } from '@/types/model/productionCatalog'
import type { ImageRecord } from '@/types/image/catalog'
import { taskTime } from '@/utils/task/display'
import type { IdentificationTaskView } from '../identificationSession'

const props = defineProps<{
  images: ImageRecord[]
  imagesReady: boolean
  imageChecking: boolean
  models: ProductionModel[]
  selectedImageId: number | null
  selectedModelId: number | null
  canIdentify: boolean
  modelUnavailable: boolean
  isIdentifying: boolean
  identificationStatus: string
  identificationFailure: string | null
  canContinueQuery: boolean
  submissionUnconfirmed: boolean
  hasResult: boolean
  task: IdentificationTaskView
}>()

const selectedModel = computed(() => props.models.find(model => model.id === props.selectedModelId))

const emit = defineEmits<{
  selectImage: [imageId: number | null]
  selectModel: [modelId: number | null]
  identify: []
  clearResult: []
  retryOriginal: []
  createCurrent: []
  queryNow: []
  refreshOriginal: []
}>()

function handleImageChange(imageId: number | null) {
  emit('selectImage', imageId)
}

function handleModelChange(modelId: number | null) {
  emit('selectModel', modelId)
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
          :disabled="!props.imagesReady || props.submissionUnconfirmed"
          clearable
          :value-on-clear="null"
          placeholder="请选择影像"
          style="width: 240px"
          @change="handleImageChange"
        >
          <el-option
            v-for="item in props.images"
            :key="item.id"
            :label="item.image_name"
            :value="item.id"
          />
        </el-select>
        <el-select
          :model-value="props.modelUnavailable ? null : props.selectedModelId"
          :disabled="props.submissionUnconfirmed"
          clearable
          :value-on-clear="null"
          placeholder="请选择模型"
          style="width: 240px"
          @change="handleModelChange"
        >
          <el-option
            v-for="item in props.models"
            :key="item.id"
            :label="`${item.model_name} · ${item.version.version}`"
            :value="item.id"
          />
        </el-select>
      </div>
      <p
        v-if="props.imageChecking"
        class="identification-status"
        role="status"
      >
        正在核对所选影像。
      </p>
      <ModelInputRequirements
        v-if="selectedModel !== undefined"
        class="identification-status"
        :version="selectedModel.version"
      />
      <p
        v-if="props.modelUnavailable && !props.task.failed"
        role="alert"
        class="identification-failure"
      >
        这个模型现在不能用于地物识别，请换一个模型。
      </p>
      <p
        v-if="props.task.actualModel !== null"
        class="identification-status"
      >
        实际受理模型 {{ props.task.actualModel }}
        <span v-if="props.task.originallySelectedVersion !== null">
          · 选择时版本 {{ props.task.originallySelectedVersion }}
        </span>
      </p>
      <p
        v-else-if="props.task.pendingVersion !== null"
        class="identification-status"
      >
        选择时版本 {{ props.task.pendingVersion }}
      </p>
      <p
        v-if="props.task.progress !== undefined && props.task.needsQuery"
        class="identification-status"
      >
        上次查到的进度 {{ props.task.progress.label }}
        <time
          v-if="props.task.progress.updatedAt !== undefined"
          :datetime="props.task.progress.updatedAt"
        > · {{ taskTime(props.task.progress.updatedAt) }}</time>
        <span v-if="props.task.progress.failureReason"> · {{ props.task.progress.failureReason }}</span>
      </p>
      <p
        v-else-if="props.task.progress?.updatedAt !== undefined"
        class="identification-status"
      >
        最近更新 <time :datetime="props.task.progress.updatedAt">{{ taskTime(props.task.progress.updatedAt) }}</time>
      </p>
      <p
        v-if="props.isIdentifying"
        class="identification-status"
        role="status"
      >
        {{ props.identificationStatus }}
      </p>
      <p
        v-else-if="props.task.endedByUser"
        class="identification-status"
        role="status"
      >
        {{ props.task.progress?.label }}
      </p>
      <p
        v-if="props.submissionUnconfirmed"
        class="identification-status"
      >
        请暂时保留本页和原选择，可继续核对这次提交。
      </p>
      <TaskAdmissionNotice
        v-if="props.task.taskId !== null && !props.submissionUnconfirmed"
        :task-id="props.task.taskId"
        :processing="props.task.processing"
      />
      <p
        v-if="!props.isIdentifying && props.identificationFailure !== null"
        class="identification-status identification-failure"
      >
        {{ props.identificationFailure }}
      </p>
      <p
        v-if="props.task.failed && props.task.retryReason !== null"
        class="identification-status"
      >
        {{ props.task.retryReason }}
      </p>
      <p
        v-if="props.task.inputReason !== null && props.task.inputReason !== props.task.retryReason"
        class="identification-status"
      >
        {{ props.task.inputReason }}
      </p>
      <p
        v-else-if="(props.task.failed || props.task.endedByUser) && props.task.currentVersion === null"
        class="identification-status"
      >
        当前没有可用版本，可以等模型可用后再新建识别。
      </p>
      <template #footer>
        <TaskExecutionActions
          v-if="props.task.taskId !== null"
          :task-id="props.task.taskId"
          :attempt-no="props.task.attemptNo"
          :can-cancel="props.task.canCancel"
          :can-stop="props.task.canStop && !props.task.needsQuery"
          kind="identification"
        />
        <el-button
          v-if="props.isIdentifying && props.task.needsQuery"
          @click="emit('queryNow')"
        >
          立即查询
        </el-button>
        <el-button
          v-if="!props.task.failed && !props.task.endedByUser || props.canContinueQuery"
          type="primary"
          :icon="Pointer"
          :loading="props.isIdentifying"
          :disabled="!props.canIdentify"
          @click="identify"
        >
          {{ props.canContinueQuery ? '继续查询' : '地物识别' }}
        </el-button>
        <div
          v-else
          class="failure-actions"
        >
          <el-button
            v-if="props.task.canRefresh"
            @click="emit('refreshOriginal')"
          >
            立即查询
          </el-button>
          <el-button
            v-if="props.task.failed"
            id="identification-retry"
            :disabled="!props.task.canRetry"
            @click="emit('retryOriginal')"
          >
            重试原任务
          </el-button>
          <el-button
            id="identification-create"
            :disabled="!props.task.canCreate"
            @click="emit('createCurrent')"
          >
            {{ props.task.currentVersion === null ? '使用当前版本新建识别' : `使用当前版本 ${props.task.currentVersion} 新建识别` }}
          </el-button>
        </div>
        <el-button
          v-if="props.hasResult"
          @click="emit('clearResult')"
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

.identification-status {
  margin: 12px 0 0;
  color: var(--el-text-color-secondary);
  font-size: 13px;
  line-height: 1.5;
}

.identification-failure {
  color: var(--el-color-danger);
}

.failure-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.failure-actions .el-button {
  margin: 0;
}
</style>
