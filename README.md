# change_dection

This template should help get you started developing with Vue 3 in Vite.

## Recommended IDE Setup

[VS Code](https://code.visualstudio.com/) + [Vue (Official)](https://marketplace.visualstudio.com/items?itemName=Vue.volar) (and disable Vetur).

## Recommended Browser Setup

- Chromium-based browsers (Chrome, Edge, Brave, etc.):
  - [Vue.js devtools](https://chromewebstore.google.com/detail/vuejs-devtools/nhdogjmejiglipccpnnnanhbledajbpd)
  - [Turn on Custom Object Formatter in Chrome DevTools](http://bit.ly/object-formatters)
- Firefox:
  - [Vue.js devtools](https://addons.mozilla.org/en-US/firefox/addon/vue-js-devtools/)
  - [Turn on Custom Object Formatter in Firefox DevTools](https://fxdx.dev/firefox-devtools-custom-object-formatters/)

## Customize configuration

See [Vite Configuration Reference](https://vite.dev/config/).

## Project Setup

```sh
npm install
```

### Compile and Hot-Reload for Development

```sh
npm run dev
```

### Compile and Minify for Production

```sh
npm run build
```

### 统一检查

```sh
npm run check
```

这条命令依次运行测试、Vue 和 TypeScript 类型检查、Oxlint 和 ESLint 检查，以及 Vite 生产构建。某项失败后，其余检查仍会运行。任何一项失败，整条命令都会返回非零退出码。构建产物写入 `dist/`。

| 命令 | 用途 |
| --- | --- |
| `npm test` | 运行 Node 测试。保留地图测试的 `jiti/register` 加载器，测试文件串行执行。 |
| `npm run type-check` | 用 `vue-tsc` 检查 TypeScript 和 Vue 单文件组件类型。 |
| `npm run lint` | 用 Oxlint 和 ESLint 检查代码，保持源文件不变。 |
| `npm run lint:fix` | 显式运行 Oxlint 和 ESLint 的自动修复，可以修改源文件。 |
| `npm run build` | 单独运行 Vite 生产构建。 |

新增测试按 `tests/**/*.test.mjs` 命名即可，包括新子目录里的文件。Node 从前端仓库根目录递归发现符合默认规则的文件，其他目录中匹配的文件也会执行。现有的定向命令可继续使用，例如 `npm run test:map` 和 `npm run test:change-session`。[Node.js 测试发现规则](https://nodejs.org/download/release/v20.19.0/docs/api/test.html#test-runner-execution-model)

逐文件执行结果和失败样例见 [#19 验收记录](docs/issue-19-checks.md)。
