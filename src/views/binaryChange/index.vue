<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, shallowRef } from 'vue'
import { useRouter } from 'vue-router'
import { getModelList } from '@/api/model'
import ImageSelectionTable from '@/components/image/ImageSelectionTable.vue'
import type { BinaryChangeInput, BinaryChangeStatus } from '@/types/binaryChange'
import type { ImageRecord } from '@/types/image'
import { getApiErrorMessage } from '@/utils/apiError'
import BinaryChangeResultDetail from './BinaryChangeResultDetail.vue'
import { useBinaryChangeTask } from './useBinaryChangeTask'

const router = useRouter()
const { task, pending, submitting, requestError, submit, refresh, reset } = useBinaryChangeTask()
const modelOptions = shallowRef<Array<{ id: number; label: string }>>([])
const modelId = shallowRef<number | null>(null)
const loadingModels = shallowRef(true)
const modelError = shallowRef<string | null>(null)
const before = shallowRef<ImageRecord | null>(null)
const after = shallowRef<ImageRecord | null>(null)
let mounted = true

const formLocked = computed(() => submitting.value || pending.value)
const isSameRecord = computed(() => before.value !== null && after.value !== null && before.value.id === after.value.id)
const input = computed<BinaryChangeInput | null>(() => {
  if (before.value === null || after.value === null || modelId.value === null || isSameRecord.value) return null
  return { before_image_id: before.value.id, after_image_id: after.value.id, model_id: modelId.value }
})

const statusText: Record<BinaryChangeStatus, string | null> = {
  QUEUED: '已加入队列，等待检测。',
  RUNNING: '正在检测…',
  SUCCEEDED: null,
  FAILED: '检测失败。',
  TIMEOUT: '检测超时。',
}
const taskStatus = computed(() => {
  if (task.value === null) return null
  if (task.value.cleanup_pending) return '后台正在清理任务…'
  return statusText[task.value.status]
})
const taskFailure = computed(() => {
  if (task.value === null || task.value.failure === null) return null
  if (task.value.failure.code === 'NO_COMMON_VALID_PIXELS') return '两期影像没有共同有效区域，请重新选择影像。'
  return task.value.failure.message
})

async function loadModels(): Promise<void> {
  loadingModels.value = true
  modelError.value = null
  const options: typeof modelOptions.value = []
  const pageSize = 100
  try {
    let page = 1
    let total: number
    do {
      const data = await getModelList({ page, pageSize, business: 'binary-change' })
      if (!mounted) return
      for (const model of data.items) {
        if (model.version !== null && model.business_capabilities.includes('binary-change')) {
          options.push({ id: model.id, label: `${model.model_name} · ${model.version.version}` })
        }
      }
      total = data.total
      page += 1
    } while ((page - 1) * pageSize < total)
    modelOptions.value = options
  } catch (error) {
    if (mounted) modelError.value = getApiErrorMessage(error, '未能加载二值检测生产模型')
  } finally {
    if (mounted) loadingModels.value = false
  }
}

function selectImage(period: 'before' | 'after', image: ImageRecord): void {
  if (formLocked.value) return
  const selection = period === 'before' ? before : after
  if (selection.value !== null && selection.value.id === image.id) return
  selection.value = image
  reset()
}

function selectModel(id: number | null): void {
  if (formLocked.value || modelId.value === id) return
  modelId.value = id
  reset()
}

function start(): Promise<void> | void {
  if (input.value !== null) return submit(input.value)
}

onMounted(() => { void loadModels() })
onBeforeUnmount(() => { mounted = false })
</script>

<template>
  <main class="binary-page">
    <header class="page-header">
      <h1>二值变化检测</h1>
      <el-button
        plain
        @click="router.push({ name: 'ChangeHistory', query: { mode: 'binary' } })"
      >
        变化历史
      </el-button>
    </header>

    <div class="image-panels">
      <section class="image-panel">
        <h2>前期影像</h2>
        <p v-if="before !== null">
          {{ before.image_name }}
        </p>
        <ImageSelectionTable
          :selected-image-id="before === null ? null : before.id"
          @select="selectImage('before', $event)"
        />
      </section>
      <section class="image-panel">
        <h2>后期影像</h2>
        <p v-if="after !== null">
          {{ after.image_name }}
        </p>
        <ImageSelectionTable
          :selected-image-id="after === null ? null : after.id"
          @select="selectImage('after', $event)"
        />
      </section>
    </div>

    <section
      class="task-panel"
      aria-label="提交检测"
    >
      <div class="task-controls">
        <label class="model-control">
          <span>检测模型与生产版本</span>
          <el-select
            :model-value="modelId"
            :disabled="formLocked"
            :loading="loadingModels"
            placeholder="请选择检测模型"
            no-data-text="暂无可用生产模型"
            @update:model-value="selectModel"
          >
            <el-option
              v-for="model in modelOptions"
              :key="model.id"
              :label="model.label"
              :value="model.id"
            />
          </el-select>
        </label>
        <el-button
          type="primary"
          :disabled="input === null || formLocked"
          :loading="submitting"
          @click="start"
        >
          开始检测
        </el-button>
      </div>
      <div
        v-if="modelError !== null"
        role="alert"
      >
        <p>{{ modelError }}</p>
        <el-button @click="loadModels">
          重新加载模型
        </el-button>
      </div>
      <p
        v-if="isSameRecord"
        role="alert"
      >
        请选择两条不同的影像记录。
      </p>
      <div
        v-if="task !== null && taskStatus !== null"
        role="status"
      >
        <p>{{ taskStatus }} {{ task.source.model.name }} · {{ task.source.model.version }}</p>
        <p v-if="pending && !task.cleanup_pending">
          可以离开此页，完成后可在变化历史查看。
        </p>
      </div>
      <p
        v-if="taskFailure !== null"
        role="alert"
      >
        {{ taskFailure }}
      </p>
      <div
        v-if="requestError !== null"
        role="alert"
      >
        <p>{{ requestError }}</p>
        <el-button
          v-if="pending"
          @click="refresh"
        >
          刷新任务状态
        </el-button>
      </div>
    </section>

    <BinaryChangeResultDetail
      v-if="task !== null && task.status === 'SUCCEEDED'"
      :task-id="task.task_id"
    />
  </main>
</template>

<style scoped>
.binary-page {
  display: grid;
  align-content: start;
  gap: 18px;
  min-height: 100%;
  padding: 24px;
  background: #f4f7fb;
}

.page-header,
.task-controls {
  display: flex;
  align-items: end;
  flex-wrap: wrap;
  gap: 14px;
}

.page-header {
  align-items: center;
  justify-content: space-between;
}

.page-header h1 {
  margin: 0;
  color: #0f172a;
  font-size: 28px;
}

.image-panels {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 350px), 1fr));
  gap: 18px;
}

.image-panel,
.task-panel {
  min-width: 0;
  padding: 22px;
  border: 1px solid #dbe3ee;
  border-radius: 16px;
  background: #fff;
}

.image-panel h2 {
  margin: 0 0 8px;
  color: #0f172a;
  font-size: 18px;
}

.task-panel [role='alert'] {
  color: var(--el-color-danger-dark-2);
}

.model-control {
  display: grid;
  gap: 6px;
  width: min(100%, 260px);
  color: #475569;
  font-size: 14px;
}
</style>
