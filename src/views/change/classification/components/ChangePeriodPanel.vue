<script setup lang="ts">
import { computed } from 'vue'
import ImageSelectionTable from '@/components/image/ImageSelectionTable.vue'
import type { ImageRecord } from '@/types/image/catalog'
import type { IdentificationArtifactCheck, ResultSourceSnapshot } from '@/types/identification/results'
import ClassAreaSummary from '@/components/result/ClassAreaSummary.vue'
import type { AreaUnit } from '@/types/common'
import type { ChangePeriodState } from '../changeSession'
import { PERIOD_CLASSIFICATION_READY } from '@/utils/change/classificationProgress'
import { identificationArtifactNotice } from '@/utils/result/identificationArtifacts'
import { formatImageResolution } from '@/utils/image/resolution'

const props = defineProps<{
  title: string
  state: ChangePeriodState
  selectedImage: ImageRecord | null
  source?: ResultSourceSnapshot | null
  artifactCheck?: IdentificationArtifactCheck
  modelSelected: boolean
  queryPaused: boolean
  canQueryResult: boolean
  canDetect: boolean
  verifying: boolean
  unit: AreaUnit
}>()

const emit = defineEmits<{
  select: [image: ImageRecord]
  refresh: []
  retryAreas: []
}>()

const isBusy = computed(() => (
  (!props.queryPaused && (props.state.kind === 'queued' || props.state.kind === 'processing'))
  || props.state.kind === 'calculating'
))
const canRefresh = computed(() => {
  const { kind } = props.state
  return kind === 'ready' || kind === 'area-failed'
    || (props.canQueryResult && (kind === 'prepared' || props.artifactCheck !== undefined))
})
const selectedImageId = computed(() => (
  props.selectedImage === null ? null : props.selectedImage.id
))
const selectedImageName = computed(() => (
  props.source != null ? (props.source.image.name ?? '未记录名称') : (displayImage.value?.image_name ?? '尚未选择影像')
))
const displayImage = computed(() => props.state.kind === 'empty' ? props.selectedImage : props.state.image)
const captureDate = computed(() => (
  props.source != null ? props.source.image.capture_date : displayImage.value?.capture_date
))
const resolution = computed(() => {
  const image = props.source?.image ?? displayImage.value
  return image === null ? '' : formatImageResolution(image)
})
const artifactNotice = computed(() => identificationArtifactNotice(props.artifactCheck))

const statusMessage = computed(() => {
  if (props.selectedImage === null) return '请选择本期影像。'
  if (!props.modelSelected) return '请选择两期共用的识别模型。'
  if (props.queryPaused && (props.state.kind === 'queued' || props.state.kind === 'processing')) {
    return '这期的进度暂时查不到。请到下方点“立即查询”核对任务状态。'
  }
  switch (props.state.kind) {
  case 'empty':
    return '选好两期影像和共用模型后，点“开始检测”即可使用已有分类并补做缺少的分类。'
  case 'queued':
    return '等待本期分类结果。'
  case 'processing':
    return '正在处理本期分类结果…'
  case 'stopping':
  case 'stopped':
    return props.state.message
  case 'prepared':
    return PERIOD_CLASSIFICATION_READY
  case 'calculating':
    return '正在根据已保存的分类图计算各类地物面积…'
  case 'failed':
  case 'area-failed':
    return props.state.reason
  case 'ready':
    return ''
  }
  throw new Error('未知的面积状态')
})

</script>

<template>
  <section class="period-panel">
    <div class="period-heading">
      <div>
        <p class="period-kicker">
          {{ title }}
        </p>
        <h2>{{ selectedImageName }}</h2>
        <p
          v-if="displayImage !== null"
          class="period-source"
        >
          影像编号：{{ displayImage.id }} · 拍摄日期：{{ captureDate ?? '未记录' }} · 分辨率 {{ resolution }}
        </p>
        <p
          v-if="source != null"
          class="period-source"
        >
          模型：{{ source.model.name ?? '未记录名称' }}{{ source.model.version === undefined ? '' : ` · ${source.model.version}` }}
        </p>
      </div>
      <el-button
        text
        type="primary"
        :disabled="!canRefresh"
        :loading="verifying"
        @click="emit('refresh')"
      >
        重新查询
      </el-button>
    </div>

    <ImageSelectionTable
      :selected-image-id="selectedImageId"
      @select="emit('select', $event)"
    />

    <div
      v-if="artifactNotice !== null"
      class="artifact-notice"
      role="status"
    >
      <p>{{ artifactNotice }}</p>
      <p v-if="artifactCheck?.status === 'MISSING' && canDetect">
        可用下方的检测按钮重新检测。系统会核对所选影像与模型并补做缺失的成果。
      </p>
    </div>

    <ClassAreaSummary
      v-if="state.kind === 'ready'"
      class="area-section"
      :classes="state.classes"
      :class-area-m2="state.classAreaM2"
      area-status="SUCCEEDED"
      :unit="unit"
    />

    <div
      v-else-if="artifactNotice === null"
      class="area-section"
    >
      <div class="area-heading">
        <div>
          <h3>六类面积</h3>
          <p>统计范围：整幅有效区域</p>
        </div>
      </div>
      <div
        v-loading="isBusy"
        class="status-card"
      >
        <p>{{ statusMessage }}</p>
        <el-button
          v-if="state.kind === 'area-failed'"
          type="primary"
          plain
          @click="emit('retryAreas')"
        >
          重试面积统计
        </el-button>
      </div>
    </div>
  </section>
</template>

<style scoped>
.period-panel {
  min-width: 0;
  padding: 22px;
  border: 1px solid #dbe3ee;
  border-radius: 16px;
  background: #ffffff;
  box-shadow: 0 12px 32px rgba(15, 23, 42, 0.07);
}

.period-heading,
.area-heading {
  display: flex;
  align-items: center;
}

.period-heading,
.area-heading {
  justify-content: space-between;
  gap: 16px;
}

.period-heading {
  margin-bottom: 18px;
}

.period-kicker {
  margin: 0 0 4px;
  color: #2563eb;
  font-size: 13px;
  font-weight: 700;
  letter-spacing: 0.08em;
}

.period-source {
  color: #667085;
  font-size: 13px;
}

.artifact-notice {
  margin-top: 16px;
  color: #92400e;
  font-size: 14px;
}

h2,
h3,
p {
  margin: 0;
}

h2 {
  color: #172033;
  font-size: 20px;
}

.area-section {
  margin-top: 22px;
  padding-top: 18px;
  border-top: 1px solid #e5eaf1;
}

.area-heading h3 {
  color: #172033;
  font-size: 17px;
}

.area-heading p {
  margin-top: 4px;
  color: #667085;
  font-size: 13px;
}

.status-card {
  display: flex;
  min-height: 190px;
  margin-top: 16px;
  padding: 20px;
  align-items: center;
  justify-content: center;
  flex-direction: column;
  gap: 14px;
  border: 1px dashed #cbd5e1;
  border-radius: 10px;
  background: #f8fafc;
  color: #667085;
  text-align: center;
}
</style>
