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

请从前端仓库根目录执行命令。Node 会递归发现符合默认规则的测试，包括 `tests/` 各业务子目录中的 `*.test.mjs`。既有定向命令可以照常使用。`npm run test:map` 使用 `jiti/register`，`npm run test:change-session` 串行运行两份测试。[Node.js 测试发现规则](https://nodejs.org/download/release/v20.19.0/docs/api/test.html#test-runner-execution-model)

| 单项命令 | 测试文件 |
| --- | --- |
| `npm run test:password-rules` | `tests/auth/passwordRules.test.mjs` |
| `node --test tests/auth/authExpiry.test.mjs` | `tests/auth/authExpiry.test.mjs` |
| `npm run test:image-catalog` | `tests/image/imageCatalog.test.mjs` |
| `npm run test:identification-results` | `tests/identification/identificationResults.test.mjs` |
| `node --test tests/change/changeResultArtifacts.test.mjs` | `tests/change/changeResultArtifacts.test.mjs` |
| `npm run test:map` | `tests/map/openlayers.test.mjs` |
| `npm run test:area-units` | `tests/utils/areaUnits.test.mjs` |
| `npm run test:vite-proxy` | `tests/config/viteProxy.test.mjs` |

统一检查的基准与失败样例见 [#19 验收记录](docs/issue-19-checks.md)。迁移前后的路径和验证结果见 [#21 资源归位验收](docs/issue-21-resource-migration.md)。
