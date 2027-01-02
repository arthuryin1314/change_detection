<script setup lang="ts">
import type { RouteLocationRaw } from 'vue-router'
import {
  accountClosureCountKinds,
  type AccountClosureBlockerKind, type AccountClosureCountKind, type AccountClosurePreview, type AccountClosureTarget,
} from '@/types/user/accounts'

defineProps<{
  checking: boolean
  submitting: boolean
  preview: AccountClosurePreview | null
  message: string
}>()

const emit = defineEmits<{ close: []; refresh: []; confirm: [] }>()

const blockerLabels: Record<AccountClosureBlockerKind, string> = {
  image_upload: '影像上传尚未完成',
  binary_change: '二值变化检测尚未结束',
  binary_repair: '二值变化检测修复尚未结束',
  identification: '单期地物识别尚未结束',
  classification_change: '地物分类对比尚未结束',
  classification_mapping: '地物分类对比正在制图',
  map_publication: '影像地图正在发布',
  vector_export: '矢量正在导出',
  pdf_report: 'PDF 报告正在生成',
  change_zip: '分类对比 ZIP 正在打包',
  download_transfer: '文件正在下载',
  cleanup: '系统正在清理或核对操作结果',
  identification_area_scan: '单期地物识别面积正在统计',
}

const countLabels: Record<AccountClosureCountKind, string> = {
  images: '影像',
  tasks: '任务记录',
  identifications: '单期地物识别成果',
  comparisons: '地物分类对比成果',
  binary_results: '二值变化检测成果',
  vector_exports: '矢量导出记录',
  pdf_reports: 'PDF 报告',
  change_zips: '分类对比 ZIP',
}

const targetLabels: Record<AccountClosureTarget['type'], string> = {
  upload: '处理上传',
  image: '查看影像',
  task: '查看任务',
}

function targetRoute({ type, id }: AccountClosureTarget): RouteLocationRaw {
  if (type === 'task') return { name: 'TaskCenter', query: { task: id } }
  return { name: 'Database', query: type === 'image' ? { imageId: id } : { uploadId: id } }
}

const imageManagement = { to: { name: 'Database' }, label: '打开影像管理' }
const taskCenter = { to: { name: 'TaskCenter' }, label: '打开任务中心' }
const fallbackDestinations: Partial<Record<AccountClosureBlockerKind, { to: RouteLocationRaw; label: string }>> = {
  image_upload: imageManagement,
  map_publication: imageManagement,
  identification_area_scan: { to: { name: 'IdentificationHistory' }, label: '查看识别历史' },
}

function fallbackDestination(kind: AccountClosureBlockerKind) {
  return fallbackDestinations[kind] ?? taskCenter
}
</script>

<template>
  <el-dialog
    :model-value="true"
    title="注销账号"
    width="min(610px, 92vw)"
    :close-on-click-modal="false"
    :show-close="!submitting"
    :close-on-press-escape="!submitting"
    @update:model-value="emit('close')"
  >
    <div class="closure-details">
      <p
        v-if="checking || submitting"
        role="status"
      >
        {{ submitting ? '正在注销账号，请等待处理结果。' : '正在核对未完成工作和待删除资料…' }}
      </p>
      <p
        v-if="message"
        role="alert"
      >
        {{ message }}
      </p>
      <template v-if="preview?.blockers.length">
        <p>请先处理下面的工作，或等待系统处理完成，再刷新状态。</p>
        <ul aria-label="当前阻挡注销的工作">
          <li
            v-for="blocker in preview.blockers"
            :key="blocker.kind"
          >
            <p>{{ blockerLabels[blocker.kind] }}（{{ blocker.count }} 项）</p>
            <div class="closure-links">
              <RouterLink
                v-for="target in blocker.targets"
                :key="`${target.type}:${target.id}`"
                :to="targetRoute(target)"
                target="_blank"
                rel="noopener"
              >
                {{ targetLabels[target.type] }} {{ target.type === 'upload' ? target.id.slice(-8) : target.id }}
              </RouterLink>
              <RouterLink
                v-if="blocker.targets.length < blocker.count && blocker.kind !== 'cleanup' && blocker.kind !== 'download_transfer'"
                :to="fallbackDestination(blocker.kind).to"
                target="_blank"
                rel="noopener"
              >
                {{ fallbackDestination(blocker.kind).label }}
              </RouterLink>
              <span v-if="blocker.targets.length === 0 && blocker.kind === 'cleanup'">
                请等待系统处理，稍后刷新状态。
              </span>
              <span v-if="blocker.kind === 'download_transfer'">
                请等待当前下载完成，或回到下载处取消传输。
              </span>
            </div>
          </li>
        </ul>
      </template>
      <template v-else-if="preview">
        <p>注销会永久删除本人账号资料、个人常用项、消息、影像、成果和临时文件，无法恢复。</p>
        <p>共享模型、其他账号的资料和已另存到本机的文件会保留。</p>
        <dl class="closure-counts">
          <template
            v-for="kind in accountClosureCountKinds"
            :key="kind"
          >
            <dt>{{ countLabels[kind] }}</dt>
            <dd>{{ preview.counts[kind] }} 项</dd>
          </template>
        </dl>
      </template>
    </div>
    <template #footer>
      <el-button
        v-if="!submitting"
        @click="emit('close')"
      >
        取消
      </el-button>
      <el-button
        v-if="!submitting"
        :disabled="checking"
        @click="emit('refresh')"
      >
        刷新状态
      </el-button>
      <el-button
        v-if="preview?.confirmation_token"
        type="danger"
        :loading="submitting"
        @click="emit('confirm')"
      >
        确认注销
      </el-button>
    </template>
  </el-dialog>
</template>

<style scoped>
.closure-details {
  max-height: 52vh;
  overflow-y: auto;
  overflow-wrap: anywhere;
}

.closure-details p {
  margin: 0 0 8px;
}

.closure-details ul {
  margin: 12px 0 0;
  padding-inline-start: 1.5em;
}

.closure-details li {
  margin-bottom: 12px;
}

.closure-links {
  display: flex;
  flex-wrap: wrap;
  gap: 6px 16px;
}

.closure-links a {
  color: var(--el-color-primary);
  text-decoration: underline;
}

.closure-counts {
  display: grid;
  grid-template-columns: 1fr max-content;
  gap: 6px 16px;
  margin: 14px 0 0;
}

.closure-counts dd {
  margin: 0;
  text-align: end;
}
</style>
