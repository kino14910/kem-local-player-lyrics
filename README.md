# kem-local-player-lyrics

KEM 独立歌词插件（`kem.id: local-lyrics`）。为 [kem-local-player](https://github.com/kino14910/kem-local-player) 提供 LRC / SYLT / USLT 歌词解析、歌词同步与桌面歌词。

插件消费公开的 Cordis 服务。`player` 和 `lyrics` 是播放器必需服务，`librarySource` 和 `footerActions` 可选。KEM 提供托盘、设置、快照和 `desktop` 服务。歌词插件可以独立构建、测试和打包。

| 贡献 | 位置 | 说明 |
| --- | --- | --- |
| Footer 按钮 | `src/client.ts` + `ctx.footerActions` | 在播放器 extras 注入桌面歌词开关，随插件卸载移除 |
| 桌面歌词 | `src/desktop-caption.ts` | KEM `ctx.desktop.openCaption()`，单行文本或双行结构化内容，每次激活独立持有句柄；浮窗控件通过 `caption.onAction()` 回写显示偏好与关闭请求 |
| 托盘开关 | `src/client.ts` + `ctx.tray` | checkbox 项，点击统一调用 `DesktopLyricsApi.toggle()` |
| 设置绑定 | `src/client.ts` + `ctx.settingBindings` | `clientControlled` 设置项调用同一个开关 API |
| 歌词来源 | `src/lyrics/` | LRC sidecar、内嵌 SYLT、内嵌 USLT 三个 Provider |
| 插件设置 | `package.json` 的 `kem.configuration` + `src/settings.ts` | 歌词偏移、桌面歌词开关、单/双行、双行布局与下一句样式（持久化键不变） |

## 依赖关系

安装不要求特定播放器插件 ID。`player` 和 `lyrics` 都可用时，Cordis 激活歌词插件。任一服务退出时，Cordis 清理当次激活，服务恢复后重新激活。缺少 `librarySource` 时仍可消费其他已注册的歌词 Provider。缺少 `footerActions` 时，托盘和设置页仍可操作桌面歌词。两个可选服务出现或替换时，各自的贡献会自动接入。

## 目录

```text
kem-local-player-lyrics/
├── package.json             # KEM manifest、配置与依赖
├── host.mjs                 # KEM API v1 必需的 Host 入口；本插件无 Host 业务
├── vite.config.ts           # 独立 ESM 客户端构建 + 产物校验
├── src/
│   ├── client.ts            # inject、Footer 按钮、托盘与设置绑定
│   ├── plugin.ts            # Provider 注册与插件运行时
│   ├── controller.ts        # 歌词加载、竞争保护与同步状态
│   ├── sync.ts              # PlaybackClock 推算、当前行/逐字定位
│   ├── settings.ts          # KEM 配置读取
│   ├── desktop-caption.ts   # 桌面 Caption 句柄与写入队列
│   ├── desktop-lyrics.ts     # 桌面歌词开关状态
│   └── lyrics/              # LRC、内嵌歌词、Provider、授权读取
├── vendor/                  # 公开 SDK 类型包
├── examples/minimal-client.ts
├── docs/local-lyrics.md     # 实现说明与边界
└── tests/
```

`@kem/plugin-api` 提供播放、歌词、授权读取与播放器底栏契约。`@kem/client-api` 提供 KEM 客户端服务契约。两者仅用于类型检查，构建时擦除。

## 开发

用满足构建依赖要求的 Node.js（例如 24 LTS）和 `package.json` 指定的 pnpm 版本运行以下命令。

```sh
pnpm install --frozen-lockfile
pnpm dev      # watch 模式重建 dist/
```

让 KEM 直连本目录即可在每次重建后自动重挂客户端插件：

- 在 KEM 的「设置 → 插件开发」填写本目录并保存，然后点「重载 Host」；或
- 启动 KEM 前设置 `KEM_DEV_PLUGIN=<本目录>`。

不走直连时用 `pnpm pack` 打出 `.tgz`，在 KEM 中通过「插件 → 导入本地插件」导入。

## 验收

```sh
pnpm run check   # svelte-check：TypeScript + Svelte
pnpm run build   # 产出 dist/client.js 与 dist/chunks/
pnpm test        # 构建 + 全部回归测试
```

测试使用 `--conditions=browser` 选中真实 Svelte 客户端导出，覆盖：LRC / SYLT / USLT 解析、授权读取、Provider 优先级、时钟与 offset、快速切歌、设置、依赖缺失、真实 Cordis 注入与卸载、构建产物图、Footer 按钮/Caption 清理与资源边界。

测试使用 `tests/host-fixture.mjs` 提供的**契约级替身**（`player` / `lyrics` / `librarySource`），因此本仓库可以脱离播放器仓库独立验证。

## 文档

- [`docs/local-lyrics.md`](docs/local-lyrics.md) —— Provider 优先级、格式实现、同步算法、生命周期与已知边界。
