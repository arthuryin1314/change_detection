<script setup lang="ts">
import { shallowRef, useId } from 'vue'

const agentPrompt = `把当前模型打成平台可上传并运行的 ZIP。先读平台模型包规范和已跑通的样例，找不到规范就向我索取，按确认的契约实现。保留原训练和预测方式，自选打包目录。从实际预测入口确认加载的权重，有歧义就列候选让我选。类别编号含义不明就问我，缺权重或输入信息就列明缺项。

带齐推理源码、实际权重、配置和运行依赖，ZIP 第一层放 manifest.yml 和 environment.yml。实现 load() 和 predict()，用同一份输入核对适配后的输出与原模型的预测结果。双时相参照 #71 的 LCD-Net，先由 align_pair() 以前期网格对齐后期，写出两期共同有效区域，再由平台校验对齐结果，通过后才加载权重并推理。

先检查 ZIP 结构和引用文件，具备条件时再实际加载权重、运行小样推理。交付 ZIP 路径、SHA256 和验证结果。条件不足时列出未验证项。实际加载和小样推理均通过后，才能说明已验证可用。`

const packageFiles = `manifest.yml
environment.yml
adapter.py
model.py
config.json
weights/model.pth`

const commonManifest = `version: 1.0.0
entrypoint: adapter:ModelAdapter
input_bands: [1, 2, 3]
input_dtype: float32
normalization: {scale: 0.00392156862745098, offset: 0}
tile_size: 256
overlap: 32
size_divisor: 32
batch_size: 1
framework: {name: pytorch, version: "2.5"}
cuda: null
resources: {cpu_cores: 2, memory_mb: 4096, gpu_count: 0}
weights: [weights/model.pth]
configs: [config.json]`

const commonDependencies = `dependencies:
  - python=3.11
  - pytorch=2.5
  - numpy`

const examples = [
  {
    title: '单期地物识别示例',
    files: packageFiles,
    manifest: `model_type: land-cover
inputs: 1
classes:
  - {id: 0, name: 其他／背景}
  - {id: 1, name: 水系}
  - {id: 2, name: 林地}
  - {id: 3, name: 道路}
  - {id: 4, name: 种植土地}
  - {id: 5, name: 房屋建筑}
class_mapping: [0, 1, 2, 3, 4, 5]
output: {contract: land-cover-6/v1, dtype: uint8, nodata: 255, prediction: probabilities}
${commonManifest}`,
    environment: `name: land-cover-example\n${commonDependencies}`,
    command: 'python -m zipfile -c ../land-cover.zip manifest.yml environment.yml adapter.py model.py config.json weights',
  },
  {
    title: '双时相变化检测示例',
    files: `${packageFiles}\nalignment.py`,
    manifest: `model_type: change-detection
inputs: 2
alignment: first-grid-nearest/v1
classes:
  - {id: 0, name: 未变化}
  - {id: 1, name: 变化}
class_mapping: [0, 1]
threshold: 0.5
output: {contract: change-detection-2/v1, dtype: uint8, nodata: 255, prediction: probabilities}
${commonManifest}`,
    environment: `name: change-detection-example\n${commonDependencies}\n  - rasterio`,
    command: 'python -m zipfile -c ../change-detection.zip manifest.yml environment.yml adapter.py alignment.py model.py config.json weights',
  },
]

type GuideSection = 'agent' | 'manual'

const exampleZip = 'lcd-net-1.1.0.zip'
const exampleUrl = `${import.meta.env.BASE_URL}model-package-examples/${exampleZip}`
const guideId = useId()
const activeSection = shallowRef<GuideSection | null>(null)
const copyStatus = shallowRef('')

function toggleSection(section: GuideSection): void {
  activeSection.value = activeSection.value === section ? null : section
}

async function copyPrompt(): Promise<void> {
  try {
    await navigator.clipboard.writeText(agentPrompt)
    copyStatus.value = '提示词已复制'
  } catch {
    copyStatus.value = '复制失败，请在提示词框内全选并手动复制。'
  }
}
</script>

<template>
  <section
    class="packaging-guide"
    aria-label="打包说明"
  >
    <h3 class="section-heading">
      <button
        type="button"
        class="section-toggle"
        :aria-controls="`${guideId}-agent`"
        :aria-expanded="activeSection === 'agent'"
        @click="toggleSection('agent')"
      >
        使用 Agent 打包
      </button>
    </h3>
    <div :id="`${guideId}-agent`">
      <template v-if="activeSection === 'agent'">
        <textarea
          :value="agentPrompt"
          aria-label="Agent 提示词"
          rows="8"
          readonly
        />
        <div class="copy-actions">
          <el-button @click="copyPrompt">
            复制提示词
          </el-button>
          <span role="status">{{ copyStatus }}</span>
        </div>
      </template>
    </div>
    <h3 class="section-heading">
      <button
        type="button"
        class="section-toggle"
        :aria-controls="`${guideId}-manual`"
        :aria-expanded="activeSection === 'manual'"
        @click="toggleSection('manual')"
      >
        手工打包
      </button>
    </h3>
    <div :id="`${guideId}-manual`">
      <template v-if="activeSection === 'manual'">
        <p>将模型运行所需的文件打成一个 ZIP，并说明如何运行模型、怎样解读结果。</p>

        <h4>第一步：新建一个打包文件夹</h4>
        <p>新建一个临时文件夹，比如「我的模型打包」。接下来把需要上传的文件复制进去，原模型工程留在原处。</p>

        <h4>第二步：放入模型运行需要的文件</h4>
        <ul>
          <li><strong>预测代码</strong>包括模型定义、调用预测的源码，以及这些代码依赖的项目源码。</li>
          <li><strong>模型权重</strong>是预测程序实际加载的训练结果，比如 <code>.pth</code> 文件。有多个权重时，先看原预测程序用的是哪一个。</li>
          <li><strong>配置文件</strong>是预测时读取的设置，比如 <code>.json</code> 或 <code>.yaml</code> 文件。</li>
        </ul>
        <p>复制时保留这些文件的目录结构和文件名。训练数据、日志、缓存和用不到的权重留在原工程。</p>

        <h4>第三步：填写模型说明和环境依赖</h4>
        <p>参照下方单期或双时相示例，将 <code>manifest.yml</code> 和 <code>environment.yml</code> 放到打包文件夹的最外层。</p>
        <ul>
          <li><code>manifest.yml</code> 告诉平台模型类型、版本、调用入口、权重位置、输入波段和输出类别。</li>
          <li><code>environment.yml</code> 告诉平台运行所需的 Python、模型框架和其他依赖。</li>
        </ul>
        <p>按实际模型填写，尤其要核对权重路径、波段和类别编号。</p>
        <details
          v-for="example in examples"
          :key="example.title"
        >
          <summary>{{ example.title }}</summary>
          <h5>临时目录内容</h5>
          <pre>{{ example.files }}</pre>
          <h5>manifest.yml</h5>
          <pre>{{ example.manifest }}</pre>
          <h5>environment.yml</h5>
          <pre>{{ example.environment }}</pre>
          <h5>生成 ZIP</h5>
          <pre>{{ example.command }}</pre>
        </details>

        <h4>第四步：让平台能够调用模型</h4>
        <p>在 <code>adapter.py</code> 中实现 <code>entrypoint</code> 指定的入口类。<code>load()</code> 加载配置和权重，<code>predict()</code> 调用原预测逻辑，返回形状为（批量大小，类别数，切片高，切片宽）的浮点概率数组。每个像元的各类概率在 [0, 1] 内，合计为 1。</p>
        <p>平台负责分块、合并、保存，并按 <code>manifest.yml</code> 的 <code>normalization</code> 归一化。请核对原预测代码，避免重复归一化。</p>

        <h4>第五步：双时相模型补充影像对齐</h4>
        <p>单期模型跳过此步。双时相按前期、后期顺序输入。网格不一致时，须在 <code>manifest.yml</code> 中声明 <code>alignment</code> 为 <code>first-grid-nearest/v1</code>，并实现 <code>align_pair(inputs, outputs, bands)</code>。</p>
        <ul>
          <li>以前期影像的像素网格为准，用最近邻重采样调整后期影像。</li>
          <li>只保留两幅影像所选波段都有效的区域，将对齐后的两幅影像保存到平台指定位置。</li>
        </ul>
        <p>平台检查对齐结果，通过后才加载权重并预测。结果中 0 表示未变化，1 表示变化，255 表示无有效数据。</p>

        <h4>第六步：压缩文件夹里的内容</h4>
        <p>选中打包文件夹里的内容压缩为 ZIP，外面不要再套一层文件夹。按示例打包时，ZIP 第一层应能看到 <code>manifest.yml</code>、<code>environment.yml</code>、<code>adapter.py</code>、模型源码、配置和权重目录。</p>

        <h4>第七步：检查后上传</h4>
        <ul>
          <li>确认 <code>manifest.yml</code> 和 <code>environment.yml</code> 位于 ZIP 最外层，<code>entrypoint</code> 对应的源码、<code>weights</code> 和 <code>configs</code> 中的路径都能在包内找到。</li>
          <li>确认权重是原预测程序实际使用的，输入波段、输出类别和编号准确，源码和运行依赖齐全。</li>
        </ul>
        <p>选择 ZIP 上传。平台先检查包结构，再在后台构建运行环境并验证模型。上传成功后可以离开，验证结果会发到右上角铃铛，也可以在「版本状态」查看进度。</p>
        <p class="package-download">
          <span>LCD-Net 1.1.0 完整示例（约 9.2 MiB）</span>
          <a
            class="el-button el-button--primary is-plain"
            :href="exampleUrl"
            :download="exampleZip"
            aria-label="下载 LCD-Net 1.1.0 ZIP"
          >下载 ZIP</a>
        </p>
      </template>
    </div>
  </section>
</template>

<style scoped>
.packaging-guide {
  padding: 0 1rem .75rem;
  border: 1px solid var(--el-border-color);
  border-radius: var(--el-border-radius-base);
}

.section-heading {
  margin: 0;
}

.section-toggle {
  display: flex;
  width: 100%;
  align-items: center;
  gap: .5rem;
  padding: .75rem 0;
  border: 0;
  background: transparent;
  color: inherit;
  text-align: left;
  font: inherit;
  cursor: pointer;
}

.section-toggle::before {
  width: .4em;
  height: .4em;
  border: solid currentColor;
  border-width: 0 1px 1px 0;
  transform: rotate(-45deg);
  content: '';
}

.section-toggle[aria-expanded='true']::before {
  transform: rotate(45deg);
}

.package-download {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: .75rem;
}

.packaging-guide textarea {
  box-sizing: border-box;
  display: block;
  width: 100%;
  padding: .5rem;
  resize: vertical;
  font: inherit;
  color: inherit;
  background: var(--el-fill-color-light);
  border: 1px solid var(--el-border-color);
  border-radius: var(--el-border-radius-base);
}

.copy-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: .5rem;
  margin-top: .5rem;
}

.packaging-guide ul {
  padding-left: 1.25rem;
}

.packaging-guide li + li {
  margin-top: .35rem;
}

.packaging-guide summary {
  cursor: pointer;
  padding: .35rem 0;
}

.packaging-guide pre {
  padding: .5rem;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  background: var(--el-fill-color-light);
}
</style>
