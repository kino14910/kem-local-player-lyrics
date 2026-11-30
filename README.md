# KEM 客户端插件模板 · 示例计数器

面向支持**原生 ESM 客户端模块**的 KEM API v1 插件模板，使用 Svelte 5、TypeScript 和 Vite。客户端与 KEM Renderer 共用同一个 Cordis 树、同一份 Svelte 运行时和同一个 document，不需要 iframe 或跨帧消息。

| 贡献 | 位置 | 说明 |
| --- | --- | --- |
| 导航页 | `src/ExamplePage.svelte` | 计数、步长设置和 Host revision |
| 底栏 | `src/ExampleFooter.svelte` | 常驻主界面底部，跨导航切换保持挂载 |
| 托盘与浮窗 | `src/client.ts` | 托盘菜单加/减/重置，浮窗同步当前计数 |
| 客户端服务 | `src/client.ts` | `ctx.provide('exampleCounter', …)`，供其他插件 `inject` |
| 插件设置 | `package.json` 的 `kem.configuration` + `src/sdk/settings.ts` | 步长写入 `settings.json`，生效值随快照下发 |
| 共享状态 | `src/example-store.ts` | 导航页、底栏和桌面菜单共用同一个 store |
| 清单读取 | `src/manifest.ts` | 从 `package.json` 读取 ID、标签与设置键前缀 |
| Host 模块 | `host.mjs` | 纯界面插件保留空的 Cordis 默认导出 |

导航页、底栏与托盘共享 `example-store` 这一个 chunk，因此三处显示的计数实时一致。Vite 通过 `codeSplitting.groups` 强制该模块单独成块，不要合并回入口。

## 开发

使用 Node.js 22 或更新版本和 `package.json` 指定的 pnpm 版本：

```sh
pnpm install --frozen-lockfile
pnpm dev
```

`pnpm dev` 以 watch 模式重建 `dist/`。让 KEM 直连本目录即可在每次重建后自动重挂客户端插件：

- 在 KEM 的「设置 → 插件开发」填写本目录并保存，然后点「重载 Host」；或
- 启动 KEM 前设置 `KEM_DEV_PLUGIN=<本目录>`。

Host 只监听 `kem.client.root`；`dist/` 变化后窗口按新哈希重新挂载，不需要再导入 `.tgz`。修改 `host.mjs` 或 `package.json` 后仍需「重载 Host」。

不走直连时，用 `pnpm pack` 打出 `.tgz`，在 KEM 中通过「插件 → 导入本地插件」导入。

## 清单与构建契约

```json
{
  "type": "module",
  "files": ["dist/", "host.mjs"],
  "kem": {
    "id": "example-counter",
    "apiVersion": 1,
    "title": "计数器",
    "description": "演示客户端插件能力",
    "client": {
      "root": "./dist",
      "entry": "./client.js",
      "label": "计数器"
    },
    "host": "./host.mjs",
    "configuration": {
      "example-counter.step": { "type": "number", "default": 1, "minimum": 1, "maximum": 10 }
    }
  }
}
```

- `kem.category` 必须取 KEM 固定分类之一（模板为 `development`），缺失时迁移为 `other`；`kem.tags` 是小写 kebab-case 自由标签，最多 20 个、单个最长 32 字符。分类与标签都参与市场搜索（如 `@category:"media" lyrics`），列表默认只展示分类。
- `kem.client.root` 相对包根目录，是**仅供客户端发布**的目录；`kem.client.entry` 相对该目录，以 `./` 开头，实际指向包内的 `dist/client.js`。
- `kem.host` 相对包根目录且必填，必须留在客户端发布目录之外。
- `kem.client.requires` 声明前置窗口模块（插件 ID，不是 npm 包名或 Cordis 服务名）；`inject` 声明 `apply(ctx)` 需要的 Cordis 服务。
- 入口必须是原生 ESM 并默认导出 Cordis 插件。相对导入保留原样，打包时保留整个 `dist/` 目录结构。
- `svelte`、`svelte/internal/client`、`svelte/internal/disclose-version`、`svelte/store`、`svelte/reactivity` 由 KEM 的 import map 提供，保持 external；其他浏览器依赖必须打包进产物。
- 组件 CSS 由 Svelte 注入（`css: 'injected'`）。`dist/` 只放 JS 模块；单文件上限 4 MiB，整个客户端目录上限 32 MiB / 1024 项。
- `vite build` 末尾由 `checkClientOutput` 校验：入口有默认导出、入口静态导入至少一个 chunk、所有裸导入都在共享列表内、单文件不超限。

## 插件设置

在 `kem.configuration` 声明设置项，键必须以 `<插件 id>.` 开头；设置页据此自动生成控件，值存放在 profile 同级的 `settings.json`。

- 读：`readSetting(snapshot, pluginId, settingKey('step'), 1)` 从快照里的 `plugins[].settings` 取生效值（存储值合法时优先，否则用声明的默认值）。
- 写：`writeSetting(key, value)` 调用 `window.kemDesktop.setPluginSetting`，主进程串行写入后 Host 重读并发布新快照。
- 卸载插件不会删除它的键；未声明的残留键在读取时被忽略。

## 其他扩展点

| 能力 | 调用 | 说明 |
| --- | --- | --- |
| 导航页 | `ctx.navRail.add({ id, label, icon?, placement?, view })` | `placement` 取 `main` 或 `footer` |
| 运行时面板 | 导航项加 `panelId`，并 `ctx.slots.register(panelId, Panel)` | 需 `inject: ['navRail', 'slots']`；注册返回的撤销函数要用 `ctx.effect` 托管 |
| 底栏 / 侧栏 | `ctx.surfaces.register('footer' \| 'sidebar', id, component)` | 跨导航页保持挂载 |
| 桌面资源 | `useDesktop(ctx, onAction)` 后调用 `menu` / `caption` | 托盘与浮窗随 Fiber 回收 |

组件可以直接使用宿主主题变量：`--color-primary-*`、`--color-surface-*`（Skeleton 主题）、`--line`、`--muted`、`--accent`、`--panel-bg`，并用 `light-dark()` 适配明暗模式。若要引入 Tailwind 或 Skeleton 组件，需要自行打包并注入样式；注意 Tailwind 的 preflight 会作用于整个宿主 document。

## 验收

```sh
pnpm run check   # TypeScript + Svelte
pnpm test        # 构建 + 校验产物图 + 用真实 Svelte 运行时激活插件
pnpm pack        # 生成可安装的 .tgz
```

`pnpm test` 用 `--conditions=browser` 选中真实 Svelte 客户端导出，原生 `import()` 入口并验证：导航项、底栏、`exampleCounter` 服务、托盘菜单与浮窗、卸载后的资源回收，以及重新激活后的状态归零；同时覆盖设置读取的默认值回退与写入委托。

在 KEM 中人工验收：

1. 启用插件，导航出现「计数器」，页面与底栏显示同一计数，切换导航后底栏保持挂载。
2. 页面、底栏和托盘分别加减，三处同步；浮窗显示「计数器 · 当前值」。
3. 修改步长，重开设置页确认值已持久化；重建后生效值不变。
4. 停用插件，导航项、底栏、托盘菜单和浮窗同时消失；重新启用后计数归零。

## 脚手架与发布

```sh
pnpm scaffold ../my-plugin my-plugin
cd ../my-plugin && pnpm install --frozen-lockfile
```

脚手架只复制源码、构建配置和测试，不复制 Git、依赖或产物；会把包名、`kem.id`、设置键前缀和 README 中的示例 ID 一并替换。`kem.category` 与 `kem.tags` 原样继承模板，发布前按实际插件调整。目标目录必须不存在。

为发布调整 `kem.title`、`kem.description`、`kem.client.label`、`kem.category`、`kem.tags` 与作者字段，移除 `private: true`，将包发布到目标 registry，再把包名和精确版本加入 KEM 市场索引。`prepack` 会重新构建；`.tgz` 包含 `dist/`、`host.mjs`、`package.json` 和 README，不包含源码与测试。
