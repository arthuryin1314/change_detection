import assert from 'node:assert/strict'
import test, { after } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'

const server = await createServer({
  configFile: false,
  optimizeDeps: { noDiscovery: true },
  resolve: { alias: { '@': fileURLToPath(new URL('../src', import.meta.url)) } },
  server: { middlewareMode: true },
})

const { createModelAssetEditor } = await server.ssrLoadModule('/src/views/modelDatabase/modelAssetEditor.ts')

after(async () => {
  await server.close()
})

test('create payload includes metadata and both asset files', async () => {
  const calls = []
  const editor = createModelAssetEditor({
    adapter: {
      async create(data) {
        calls.push(data)
      },
      async update() {
        throw new Error('unexpected update')
      },
    },
  })

  editor.open(null)
  editor.draft.model_name = '模型一'
  editor.draft.model_type = 'semantic_segmentation'
  editor.draft.framework = 'PyTorch'
  editor.draft.description = '有效描述文本'

  editor.selectFile('weight', new File(['weight'], 'weights.pth'))
  editor.selectFile('model_file', new File(['source'], 'model.py'))

  assert.equal(await editor.submit(), true)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].get('model_name'), '模型一')
  assert.equal(calls[0].get('model_type'), 'semantic_segmentation')
  assert.equal(calls[0].get('framework'), 'PyTorch')
  assert.equal(calls[0].get('description'), '有效描述文本')
  assert.equal(calls[0].get('weight').name, 'weights.pth')
  assert.equal(calls[0].get('model_file').name, 'model.py')
})

test('create payload requires both asset files', async () => {
  const calls = []
  const editor = createModelAssetEditor({
    adapter: {
      async create(data) {
        calls.push(data)
      },
      async update() {
        throw new Error('unexpected update')
      },
    },
  })

  editor.open(null)
  editor.draft.model_name = '模型一'
  editor.draft.model_type = 'semantic_segmentation'
  editor.draft.framework = 'PyTorch'
  editor.draft.description = '有效描述'

  assert.equal(await editor.submit(), false)
  assert.equal(calls.length, 0)
})

test('edit payload omits files when no replacement is selected', async () => {
  const calls = []
  const record = {
    id: 8,
    model_name: '旧模型',
    model_type: 'change_detection',
    framework: 'ONNX',
    weight: 'old.onnx',
    model_file: 'old.py',
    description: null,
    update_date: null,
  }
  const editor = createModelAssetEditor({
    adapter: {
      async create() {
        throw new Error('unexpected create')
      },
      async update(id, data) {
        calls.push({ id, data })
        return null
      },
    },
  })

  editor.open(record)
  assert.equal(editor.mode.value, 'edit')
  editor.draft.description = '只更新元数据'

  assert.equal(await editor.submit(), true)

  assert.equal(calls.length, 1)
  assert.equal(calls[0].id, 8)
  assert.equal(calls[0].data.get('model_name'), '旧模型')
  assert.equal(calls[0].data.get('description'), '只更新元数据')
  assert.equal(calls[0].data.has('weight'), false)
  assert.equal(calls[0].data.has('model_file'), false)
})

test('edit payload includes only selected replacement files', async () => {
  const calls = []
  const editor = createModelAssetEditor({
    adapter: {
      async create() {
        throw new Error('unexpected create')
      },
      async update(id, data) {
        calls.push({ id, data })
        return null
      },
    },
  })

  editor.open({
    id: 9,
    model_name: '待替换模型',
    model_type: 'change_detection',
    framework: 'PyTorch',
    weight: 'old.pth',
    model_file: 'old.py',
    description: '旧描述',
    update_date: null,
  })
  editor.selectFile('weight', new File(['replacement'], 'new.pth'))

  assert.equal(await editor.submit(), true)

  assert.equal(calls.length, 1)
  assert.equal(calls[0].data.get('weight').name, 'new.pth')
  assert.equal(calls[0].data.has('model_file'), false)
})

test('file selection rejects unsupported extensions and oversized files', () => {
  const editor = createModelAssetEditor({
    adapter: {
      async create() {
        throw new Error('unexpected create')
      },
      async update() {
        throw new Error('unexpected update')
      },
    },
  })

  editor.open(null)

  assert.equal(editor.selectFile('weight', new File(['x'], 'weights.bin')), false)
  assert.equal(editor.weight.file, null)
  assert.match(editor.weight.error, /pth|pt|h5|onnx|pdparams/)
  assert.equal(editor.selectFile('model_file', new File(['x'], 'model.exe')), false)
  assert.equal(editor.modelFile.file, null)
  assert.match(editor.modelFile.error, /py|zip/)
  assert.equal(editor.selectFile('weight', { name: 'large.pth', size: 1024 ** 3 + 1 }), false)
  assert.match(editor.weight.error, /1 GB/)
  assert.equal(editor.selectFile('model_file', { name: 'large.zip', size: 100 * 1024 ** 2 + 1 }), false)
  assert.match(editor.modelFile.error, /100 MB/)
})

test('draft validation applies create and edit field rules', () => {
  const editor = createModelAssetEditor({
    adapter: {
      async create() {
        throw new Error('unexpected create')
      },
      async update() {
        throw new Error('unexpected update')
      },
    },
  })

  editor.open(null)
  editor.draft.model_name = 'a'
  editor.draft.model_type = 'unsupported'
  editor.draft.framework = 'Unknown'
  editor.draft.description = '短'
  assert.equal(editor.validate(), false)
  assert.match(editor.errors.model_name, /2 到 40/)
  assert.match(editor.errors.model_type, /模型类型/)
  assert.match(editor.errors.framework, /模型框架/)
  assert.match(editor.errors.description, /5 到 200/)

  editor.draft.model_name = '有效模型'
  editor.draft.model_type = 'semantic_segmentation'
  editor.draft.framework = 'PyTorch'
  editor.draft.description = ''
  assert.equal(editor.validate(), false)
  assert.match(editor.errors.description, /5 到 200/)

  editor.open({
    id: 3,
    model_name: '编辑模型',
    model_type: 'change_detection',
    framework: 'ONNX',
    weight: 'old.onnx',
    model_file: 'old.py',
    description: '旧描述',
    update_date: null,
  })
  editor.draft.description = ''
  assert.equal(editor.validate(), true)
  editor.draft.description = 'x'.repeat(201)
  assert.equal(editor.validate(), false)
  assert.match(editor.errors.description, /不超过 200/)
})

test('double submit sends only one request and exposes submitting state', async () => {
  const calls = []
  let release
  const pending = new Promise(resolve => { release = resolve })
  const editor = createModelAssetEditor({
    adapter: {
      async create(data) {
        calls.push(data)
        await pending
      },
      async update() {
        throw new Error('unexpected update')
      },
    },
  })

  editor.open(null)
  editor.draft.model_name = '防重复模型'
  editor.draft.model_type = 'semantic_segmentation'
  editor.draft.framework = 'PyTorch'
  editor.draft.description = '足够长的描述'
  editor.selectFile('weight', new File(['weight'], 'weights.pt'))
  editor.selectFile('model_file', new File(['source'], 'model.py'))

  const first = editor.submit()
  assert.equal(editor.isSubmitting.value, true)
  assert.equal(await editor.submit(), false)
  assert.equal(calls.length, 1)
  release()
  assert.equal(await first, true)
  assert.equal(editor.isSubmitting.value, false)
})

test('close is blocked while a submit is in progress', async () => {
  let release
  const pending = new Promise(resolve => { release = resolve })
  const editor = createModelAssetEditor({
    adapter: {
      async create() {
        await pending
      },
      async update() {
        throw new Error('unexpected update')
      },
    },
  })

  editor.open(null)
  editor.draft.model_name = '提交中不可关闭'
  editor.draft.model_type = 'semantic_segmentation'
  editor.draft.framework = 'PyTorch'
  editor.draft.description = '提交中的合法描述'
  editor.selectFile('weight', new File(['weight'], 'weights.pth'))
  editor.selectFile('model_file', new File(['source'], 'model.py'))

  const first = editor.submit()
  assert.equal(editor.close(), false)
  release()
  await first
  assert.equal(editor.close(), true)
})

test('failed submit keeps the draft and selected files', async () => {
  const editor = createModelAssetEditor({
    adapter: {
      async create() {
        throw new Error('保存失败')
      },
      async update() {
        throw new Error('unexpected update')
      },
    },
  })

  editor.open(null)
  editor.draft.model_name = '失败后保留'
  editor.draft.model_type = 'semantic_segmentation'
  editor.draft.framework = 'PyTorch'
  editor.draft.description = '失败后仍然保留的描述'
  editor.selectFile('weight', new File(['weight'], 'weights.h5'))
  editor.selectFile('model_file', new File(['source'], 'model.zip'))

  await assert.rejects(editor.submit(), /保存失败/)

  assert.equal(editor.draft.model_name, '失败后保留')
  assert.equal(editor.draft.description, '失败后仍然保留的描述')
  assert.equal(editor.weight.file.name, 'weights.h5')
  assert.equal(editor.modelFile.file.name, 'model.zip')
  assert.equal(editor.error.value, '保存失败')
  assert.equal(editor.isSubmitting.value, false)
})

test('close resets the editor draft and file slots', () => {
  const editor = createModelAssetEditor({
    adapter: {
      async create() {
        throw new Error('unexpected create')
      },
      async update() {
        throw new Error('unexpected update')
      },
    },
  })

  editor.open({
    id: 11,
    model_name: '待关闭模型',
    model_type: 'target_extraction',
    framework: 'TensorFlow',
    weight: 'current.h5',
    model_file: 'current.py',
    description: '编辑中的描述',
    update_date: null,
  })
  editor.draft.model_name = '草稿名称'
  editor.selectFile('weight', new File(['weight'], 'replacement.h5'))
  editor.selectFile('model_file', new File(['source'], 'replacement.py'))

  editor.close()

  assert.equal(editor.mode.value, 'create')
  assert.equal(editor.draft.model_name, '')
  assert.equal(editor.draft.model_type, '')
  assert.equal(editor.draft.framework, '')
  assert.equal(editor.draft.description, '')
  assert.equal(editor.weight.currentName, '')
  assert.equal(editor.weight.file, null)
  assert.equal(editor.modelFile.currentName, '')
  assert.equal(editor.modelFile.file, null)
})
