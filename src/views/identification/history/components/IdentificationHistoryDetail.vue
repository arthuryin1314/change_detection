<script setup lang="ts">
import { computed, shallowRef, watch } from 'vue'
import type Map from 'ol/Map.js'
import BaseOlMap from '@/components/map/BaseOlMap.vue'
import LegendPanel from '@/components/identification/LegendPanel.vue'
import { useClassificationDisplay } from '@/composables/identification/useClassificationDisplay'
import {
  exportIdentificationVector,
  renderIdentificationResult,
} from '@/api/identification/results'
import { getImageDetails } from '@/api/image/catalog'
import ImagePreviewDialog from '@/components/image/ImagePreviewDialog.vue'
import type { IdentificationHistoryDetail } from '@/types/identification/results'
import { getPublicErrorMessage } from '@/utils/http/apiError'
import type { AreaUnit } from '@/types/common'
import ClassAreaSummary from '@/components/result/ClassAreaSummary.vue'
import ResultSourceSummary from '@/components/result/ResultSourceSummary.vue'
import { useHistoryImagePreview } from '@/composables/history/useHistoryImagePreview'
import ResultVectorExport from '@/components/result/ResultVectorExport.vue'
import { identificationArtifactLabel, identificationArtifactNotice } from '@/utils/result/identificationArtifacts'
import { resultModelVersionLabels } from '@/utils/model/resultModel'
import type { IdentificationRepairView } from '../identificationRepair'

const props = defineProps<{
  detail: IdentificationHistoryDetail
  unit: AreaUnit
  repair?: IdentificationRepairView
  openingOriginal?: boolean
}>()

const emit = defineEmits<{
  back: []
  openOriginal: [resultId: string, taskId: number | null]
  refresh: []
  repair: []
}>()

const map = shallowRef<Map | null>(null)
const display = useClassificationDisplay(renderIdentificationResult, 0.78)
const displayView = display.view
const checkedLegends = computed({
  get: () => displayView.value.checkedLegends,
  set: display.setCheckedLegends,
})
const opacity = computed({
  get: () => displayView.value.opacity,
  set: display.setOpacity,
})
const canRender = computed(() => props.detail.render_status === 'AVAILABLE' && props.detail.render_grid !== null)
const gridError = computed(() => props.detail.render_status === 'AVAILABLE' && props.detail.render_grid === null
  ? getPublicErrorMessage(props.detail.render_error) ?? '这条记录缺少可用的地图定位信息，暂时无法显示分类图。请点页面上方的“刷新”重新检查。'
  : null)
const imagePreview = useHistoryImagePreview(getImageDetails)
const imagePreviewView = imagePreview.view
const artifactNotice = computed(() => identificationArtifactNotice(props.detail.artifact_check))
const mapLabel = computed(() => {
  if (displayView.value.error !== null || gridError.value !== null) return '显示失败'
  if (displayView.value.rendering) return '正在更新分类图'
  if (canRender.value && checkedLegends.value.length === 0) return '已隐藏全部地物'
  const status = props.detail.render_status
  return status === 'UNAVAILABLE' ? '分类图不可用' : identificationArtifactLabel(status)
})
let mapPositioned = false

function formatDate(value: string | null): string {
  if (value === null) return '未记录'
  return new Intl.DateTimeFormat('zh-CN', {
    dateStyle: 'medium',
    timeStyle: 'medium',
    hour12: false,
  }).format(new Date(value))
}

function renderSize(width: number, height: number): { width: number; height: number } {
  const scale = Math.min(1200 / width, 620 / height)
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  }
}

function loadRender(): void {
  const currentMap = map.value
  const { render_grid: grid, render_status: status, result_id: resultId } = props.detail
  if (status !== 'AVAILABLE' || currentMap === null || grid === null) {
    display.clear()
    return
  }
  const extent = grid.bounds
  if (!mapPositioned) {
    currentMap.getView().fit(extent, {
      padding: [32, 32, 32, 32],
      maxZoom: 16,
    })
    mapPositioned = true
  }
  const size = renderSize(extent[2] - extent[0], extent[3] - extent[1])
  void display.show({ resultId, grid, size })
}

function handleMapReady(mapInstance: Map, restored: boolean): void {
  mapPositioned = restored
  map.value = mapInstance
  display.attachMap(mapInstance)
  loadRender()
}

function handleMapDestroyed(): void {
  display.clear()
  display.attachMap(null)
  map.value = null
}

function setImagePreviewVisible(value: boolean): void {
  if (!value) imagePreview.close()
}

watch(() => props.detail, (detail, previous) => {
  if (detail.result_id === previous.result_id) loadRender()
})
</script>

<template>
  <article class="detail-panel">
    <header class="detail-heading">
      <div>
        <p class="eyebrow">
          CLASSIFICATION RESULT
        </p>
        <h2>{{ detail.source?.image.name || '未记录名称' }}</h2>
        <p>完成于 {{ formatDate(detail.completed_at) }}</p>
      </div>
      <div class="actions">
        <ResultVectorExport
          :key="detail.result_id"
          :result-id="detail.result_id"
          filename-prefix="identification"
          :download-file="exportIdentificationVector"
        />
        <el-button @click="emit('back')">
          返回列表
        </el-button>
        <el-button
          :loading="openingOriginal"
          @click="emit('openOriginal', detail.result_id, detail.task_id ?? null)"
        >
          回到原任务
        </el-button>
        <el-button
          type="primary"
          plain
          :disabled="repair?.busy"
          @click="emit('refresh')"
        >
          刷新
        </el-button>
      </div>
    </header>

    <p
      v-if="detail.model != null"
      class="model-unavailable"
      role="status"
    >
      {{ [detail.model.name, detail.model.version, resultModelVersionLabels[detail.model.status]].filter(Boolean).join(' · ') }}
    </p>
    <p
      v-else-if="!detail.model_available"
      class="model-unavailable"
      role="status"
    >
      原模型不可用，不能重新执行。这条历史记录仍可查看。
    </p>
    <ResultSourceSummary
      title="当时使用的影像和模型"
      :source="detail.source"
      :image-id="detail.source_image_id"
      :image-version="detail.image_content_sha256"
      :model-version="detail.weight_content_sha256"
      :pipeline-version="detail.pipeline_version"
      :scheme-version="detail.classification_scheme_version"
      @open-image="imagePreview.open"
    />

    <section class="map-card">
      <div class="section-heading">
        <div>
          <h3>分类图</h3>
          <p>这里显示的是上次保存的分类图，查看时不会重新识别。</p>
        </div>
        <el-tag
          :type="displayView.error !== null || gridError !== null ? 'danger' : detail.render_status === 'AVAILABLE' ? 'success' : 'warning'"
          effect="plain"
          role="status"
        >
          {{ mapLabel }}
        </el-tag>
      </div>
      <div class="map-layout">
        <div class="map-frame">
          <BaseOlMap
            :key="detail.result_id"
            scene="identificationHistory"
            :view-key="detail.result_id"
            @ready="handleMapReady"
            @destroyed="handleMapDestroyed"
          />
          <div
            v-if="!canRender"
            class="map-message"
          >
            <div
              v-if="artifactNotice !== null"
              role="status"
            >
              <p>{{ artifactNotice }}</p>
              <template v-if="detail.artifact_check?.status === 'MISSING'">
                <template v-if="repair?.available">
                  <p>系统会核对原影像和模型版本，再补回缺失文件。</p>
                  <el-button
                    link
                    type="primary"
                    :loading="repair.busy"
                    :disabled="repair.disabled"
                    @click="emit('repair')"
                  >
                    补回缺失文件
                  </el-button>
                  <p v-if="repair.message !== null">
                    {{ repair.message }}
                  </p>
                </template>
                <p v-else>
                  请联系开发人员处理这条记录的缺件。
                </p>
              </template>
            </div>
            <p v-else-if="detail.render_status === 'UNAVAILABLE'">
              分类图暂时打不开，其他已保存的信息仍可查看。如需恢复分类图，请联系开发人员。
            </p>
            <p v-else-if="detail.grid === undefined">
              这条记录没有保存地图定位信息，无法在地图上显示分类图。
            </p>
            <p
              v-else-if="gridError !== null"
              role="alert"
            >
              {{ gridError }}
            </p>
          </div>
        </div>
        <aside v-if="canRender">
          <LegendPanel
            v-model:opacity="opacity"
            v-model:checked-legends="checkedLegends"
            has-result
          />
          <div
            v-if="displayView.error !== null"
            class="render-notice"
            role="alert"
          >
            <p>{{ displayView.error }}<span v-if="displayView.showingPrevious">地图仍显示上次选择。</span></p>
            <el-button
              link
              :loading="displayView.rendering"
              @click="display.retry"
            >
              重试分类图
            </el-button>
          </div>
          <p
            v-else-if="displayView.showingPrevious"
            class="render-notice"
            role="status"
          >
            地图暂时显示上次选择。
          </p>
        </aside>
      </div>
      <dl
        v-if="detail.grid !== undefined"
        class="grid-meta"
      >
        <div>
          <dt>坐标系</dt>
          <dd>{{ detail.crs_label }}</dd>
          <dd v-if="detail.grid.crs !== null">
            <details class="crs-definition">
              <summary>查看完整定义</summary>
              <p>{{ detail.grid.crs }}</p>
            </details>
          </dd>
        </div>
        <div>
          <dt>分辨率</dt>
          <dd>{{ detail.grid.resolution === null ? '未记录' : detail.grid.resolution.join(' × ') }}</dd>
        </div>
        <div>
          <dt>栅格尺寸</dt>
          <dd>{{ detail.grid.width === null ? '未记录' : detail.grid.width }} × {{ detail.grid.height === null ? '未记录' : detail.grid.height }}</dd>
        </div>
        <div class="wide-meta">
          <dt>结果范围</dt>
          <dd>{{ detail.grid.bounds === null ? '未记录' : detail.grid.bounds.join(', ') }}</dd>
        </div>
      </dl>
      <details class="crs-definition result-identity">
        <summary>结果识别码（供排查问题使用）</summary>
        <code>{{ detail.identity_sha256 }}</code>
      </details>
    </section>

    <ClassAreaSummary
      class="area-card"
      :classes="detail.classes"
      :class-area-m2="detail.class_area_m2"
      :area-status="detail.area_status"
      :unit="unit"
    />

    <ImagePreviewDialog
      :model-value="imagePreviewView.visible"
      :image="imagePreviewView.image"
      title="历史结果源影像"
      :loading="imagePreviewView.status === 'loading'"
      :error="imagePreviewView.error"
      @update:model-value="setImagePreviewVisible"
    />
  </article>
</template>

<style scoped>
.detail-panel {
  display: grid;
  min-width: 0;
  gap: 16px;
}

.detail-heading,
.section-heading {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 16px;
}

.detail-heading h2,
.detail-heading p,
.section-heading h3,
.section-heading p {
  margin: 0;
}

.detail-heading h2 {
  margin-top: 4px;
  color: #172033;
  font-size: 24px;
}

.detail-heading p:not(.eyebrow),
.section-heading p {
  margin-top: 4px;
  color: #667085;
  font-size: 13px;
}

.eyebrow {
  color: #2563eb;
  font-size: 11px;
  font-weight: 800;
  letter-spacing: 0.12em;
}

.actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}

.map-card,
.area-card {
  padding: 18px;
  border: 1px solid #e5eaf1;
  border-radius: 12px;
  background: #fff;
}

.map-layout {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  margin-top: 14px;
}

.map-layout > aside {
  max-width: 100%;
}

.map-frame {
  flex: 1 1 300px;
  min-width: 0;
  position: relative;
  height: 380px;
  overflow: hidden;
  border-radius: 10px;
  background: #e8eef5;
}

.map-message {
  position: absolute;
  inset: 0;
  z-index: 20;
  display: grid;
  place-items: center;
  background: rgba(248, 250, 252, 0.88);
  color: #667085;
}

.render-notice {
  max-width: 300px;
  margin: 8px 0 0;
  color: #475467;
  font-size: 13px;
}

.render-notice p {
  margin: 0;
}

.grid-meta {
  display: grid;
  margin: 14px 0 0;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 10px;
}

.grid-meta div {
  min-width: 0;
  padding: 10px;
  border-radius: 8px;
  background: #f8fafc;
}

.grid-meta .wide-meta {
  grid-column: 1 / -1;
}

.grid-meta dt,
.grid-meta dd {
  margin: 0;
}

.crs-definition summary {
  margin-top: 6px;
  color: #2563eb;
  cursor: pointer;
}

.crs-definition p {
  max-height: 180px;
  margin: 8px 0 0;
  overflow: auto;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  font-weight: 400;
}

.result-identity code {
  overflow-wrap: anywhere;
}

.grid-meta dt {
  color: #667085;
  font-size: 12px;
}

.grid-meta dd {
  margin-top: 3px;
  color: #344054;
  font-size: 13px;
  font-weight: 700;
  overflow-wrap: anywhere;
}

@media (max-width: 760px) {
  .detail-heading {
    align-items: stretch;
    flex-direction: column;
  }

  .grid-meta {
    grid-template-columns: 1fr;
  }
}
</style>
