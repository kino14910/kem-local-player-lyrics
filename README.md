# kem-local-player-lyrics

KEM 独立歌词插件（`kem.id: local-lyrics`）。为 [kem-local-player](https://github.com/kino14910/kem-local-player) 提供 LRC / SYLT / USLT 歌词解析、歌词同步、歌词导航页与桌面歌词。

插件**只**通过三个公开服务与播放器通信：`player`、`lyrics`、`librarySource`。它不导入播放器的内部实现，可以单独构建、单独测试、单独发布。

| 贡献 | 位置 | 说明 |
| --- | --- | --- |
| 导航页 | `src/LyricsPage.svelte` | 滚动定位、当前行/逐字高亮、加载中/无歌词/失败重试、点击跳转 |
| 底栏 | `src/LyricsFooter.svelte` | 常驻当前歌词行 |
| 桌面歌词 | `src/desktop-caption.ts` | KEM `kemDesktop.contributions` Caption bridge，独立 scope |
| 歌词来源 | `src/lyrics/` | LRC sidecar、内嵌 SYLT、内嵌 USLT 三个 Provider |
| 插件设置 | `package.json` 的 `kem.configuration` + `src/settings.ts` | 歌词偏移、桌面歌词开关 |

## 依赖关系

```text
KEM / Cordis
  └─ local-player  ── provides ──> player, lyrics, librarySource
        ▲                                │ inject
        └── requires: local-player ── local-lyrics
```

播放器先加载、歌词插件后加载；卸载顺序相反。`local-player` 未安装或未启用时，歌词插件保持未激活，不执行 `apply`。

## 目录

```text
kem-local-player-lyrics/
├── package.json             # KEM manifest、配置与依赖
├── host.mjs                 # KEM API v1 必需的 Host 入口；本插件无 Host 业务
├── vite.config.ts           # 独立 ESM 客户端构建 + 产物校验
├── src/
│   ├── client.ts            # inject、NavRail、footer、桌面 Caption
│   ├── plugin.ts            # Provider 注册与插件运行时
│   ├── controller.ts        # 歌词加载、竞争保护与同步状态
│   ├── sync.ts              # PlaybackClock 推算、当前行/逐字定位
│   ├── settings.ts          # KEM 配置读取
│   ├── runtime.ts           # 页面到运行时的单例引用
│   ├── LyricsPage.svelte    # 歌词页
│   ├── LyricsFooter.svelte  # 常驻底栏
│   └── lyrics/              # LRC、内嵌歌词、Provider、授权读取
├── packages/plugin-api/     # 公开类型契约（与 kem-local-player 同步）
├── examples/minimal-client.ts
├── docs/local-lyrics.md     # 实现说明与边界
└── tests/
```

`packages/plugin-api` 是 `@kem/plugin-api` 的本地副本，只含类型（编译后被擦除）。它与 `kem-local-player` 仓库中的同名包保持同步；升级播放器 API 后需同时更新此副本。

## 开发

需要 Node.js 22+ 与 `package.json` 指定的 pnpm 版本：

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

测试使用 `--conditions=browser` 选中真实 Svelte 客户端导出，覆盖：LRC / SYLT / USLT 解析、授权读取、Provider 优先级、时钟与 offset、快速切歌、设置、依赖缺失、真实 Cordis 注入与卸载、构建产物图、NavRail/footer/Caption 清理与资源边界。

测试使用 `tests/host-fixture.mjs` 提供的**契约级替身**（`player` / `lyrics` / `librarySource`），因此本仓库可以脱离播放器仓库独立验证。

## 文档

- [`docs/local-lyrics.md`](docs/local-lyrics.md) —— Provider 优先级、格式实现、同步算法、生命周期与已知边界。
