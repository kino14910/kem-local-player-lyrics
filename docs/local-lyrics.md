# local-lyrics 独立插件

本仓库是独立的 KEM 客户端插件（`manifest.json` 的 `id: local-lyrics`），负责歌词解析、Provider 注册、同步和桌面 Caption。它通过 Cordis 公开服务访问播放和歌词能力。

## 1. 目录与依赖

```text
kem-local-player-lyrics/
├── package.json             # KEM manifest、配置和依赖
├── host.mjs                 # KEM API v1 必需的 Host 入口；本插件无 Host 业务
├── vite.config.ts           # 独立 ESM 客户端构建
├── src/
│   ├── client.ts            # inject、Footer 按钮、桌面 Caption
│   ├── plugin.ts            # Provider 注册和插件运行时
│   ├── controller.ts        # 歌词加载、竞争保护和同步状态
│   ├── sync.ts              # PlaybackClock 推算与当前行/逐字定位
│   ├── settings.ts          # KEM 配置读取
│   ├── desktop-caption.ts   # 桌面 Caption 句柄与写入队列
│   ├── desktop-lyrics.ts     # 桌面歌词开关状态
│   └── lyrics/              # LRC、内嵌歌词、Provider 和授权读取
├── vendor/                  # 公开 SDK 类型包
├── examples/minimal-client.ts
├── docs/local-lyrics.md
└── tests/
```

安装独立于播放插件 ID。manifest 声明 `local-lyrics` 客户端入口，服务依赖由客户端声明。`player` 和 `lyrics` 都可用时激活。缺少 `librarySource` 时仍可消费其他 Provider。缺少 `footerActions` 时仍可使用设置和托盘。两个可选服务分别由 `ctx.inject()` 子作用域管理，服务卸载时撤销对应贡献，服务提供或替换时重新登记。

`@kem/plugin-api` 和 `@kem/client-api` 是 type-only SDK。歌词客户端使用 `Pick<ClientServices, ...>` 声明实际需要的 KEM 服务，运行产物由 KEM import map 提供共享 Svelte 运行时，其余客户端代码打入 `dist/`。

## 2. 构建与安装

在仓库根目录：

```sh
pnpm install --frozen-lockfile
pnpm run build
pnpm run check
pnpm test
```

打包并安装到 KEM：

```sh
pnpm pack
```

在 KEM「插件 → 导入本地插件」中选择生成的 tgz。发布包必须包含 `dist/client.js`、整个 `dist/chunks/` 和 `host.mjs`。播放器公开服务就绪后，歌词界面会激活。

## 3. Provider 与来源优先级

`librarySource` 就绪时，插件在对应的 Cordis 子作用域注册三个 Provider。

| 优先级 | Provider id | 来源 | 行为 |
| --- | --- | --- | --- |
| 30 | `local-lyrics.lrc` | 同目录 `.lrc` | 用户可直接修改，作为明确的外部覆盖 |
| 20 | `local-lyrics.sylt` | 音频内嵌 SYLT | 有可靠同步时间，仅次于外部 LRC |
| 10 | `local-lyrics.uslt` | 音频内嵌 USLT | 纯文本兜底，不伪造时间轴 |

`LyricsService` 按 priority 降序顺序查询；同级按注册顺序。返回 `null`、抛错、超时或无效文档都继续下一个 Provider，全部无结果则返回 `null`。顺序查询避免同时读取多个来源，也无需并发结果仲裁。

注册方式：

```ts
const dispose = ctx.lyrics.register(
  { id: 'example.provider', priority: 1, get: async () => documentOrNull },
  { scope: ctx },
);
```

`scope: ctx` 使 Provider 随消费者 Fiber 自动注销；显式调用注销函数同样安全。

## 4. 格式实现

所有结果统一为公开 `LyricsDocument`，时间单位全部为秒；播放器侧的 `lyrics` 服务会再校验并冻结一次。

- **LRC**：支持 `[mm:ss]`、`[mm:ss.xx]`、`[mm:ss.xxx]`、多时间标签、`[offset:±ms]`、元数据标签、BOM 和 CR/LF/CRLF；时间排序，纯文本使用 `timed: false`。超过 512 KiB 的文件交给后续 Provider。大小合规时分块读取并以 UTF-8 解码。
- **SYLT**：仅把 `timeStampFormat === 2` 的毫秒时间转换为秒；跳过 MPEG-frame 时间和空文本。下一行开始时间作为上一行 `end`；每行同时保留一个同文本 `word`，不虚构真实逐字时间。
- **USLT**：输出 `timed: false`、每行 `at: 0`，禁止 `end` 和 `words`；保留内部空行，去除首尾空行。
- **内嵌读取**：通过 `librarySource.open(audioHandle)` 分块读取最多 4 MiB 前缀，`finally` 关闭 Reader；SYLT/USLT 共用一次解析和 32 条有界 memo，卸载时清空。

## 5. 同步与异步竞争

位置只来自 `PlaybackClock`：

```text
position = positionSeconds + (monotonicNow - anchorMonotonicMs) / 1000 * rate
displayTime = line.at + document.offsetSeconds + userOffsetSeconds
```

- 播放器状态变化和 seek 后重新读取时钟锚点。
- UI 每 100 ms 刷新，每 500 ms 重新锚定；定时器只决定刷新频率，不模拟播放时间。
- `rate === 0` 时位置保持不动，支持暂停；seek、切歌和 offset 都参与计算。
- 每次歌词请求带 generation token。快速切歌或卸载后，旧结果被丢弃，不能覆盖新歌曲。
- `NOT_FOUND` 清空当前歌词，其他失败进入可重试错误状态。
- 支持重复时间、显式行结束、逐字索引、非同步文本和点击行跳转。

## 6. UI、桌面歌词与设置

- 本插件不在播放器内提供歌词页面或 footer 歌词行，只保留 footer 的桌面歌词开关与桌面 Caption。
- 桌面歌词使用 `ctx.desktop.openCaption()`，每次激活持有独立的 Caption 句柄。单行模式继续写入纯字符串；双行模式写入 `{ dual: true, layout, lines }` 结构化内容，由 KEM 负责字体、间距、窗口尺寸与悬浮控件。
- KEM 浮窗提供上一首、播放/暂停、下一首、锁定、设置和关闭控件。显示偏好通过 `caption.onAction()` 回到插件：`line-mode` 与 `layout` 立即更新显示并调用 `ctx.desktop.setSetting` 持久化，`close` 走 `DesktopLyricsApi.setEnabled(false)`；播放命令由 KEM 转发给现有媒体会话，不重复实现播放逻辑。锁定与窗口位置属于宿主浮窗状态，不写入插件设置。
- 双行歌词取当前行与下一句；最后一行没有下一句时保留上一对（上一句 + 当前句），不显示空行、不重复当前句，也不循环回第一句。下一句为空文本时只显示当前行。歌曲没有可用定时歌词时用歌曲名填充，避免歌词区域消失。
- 布局 `居中 / 左对齐 / 右对齐` 为上下排列；`左右分离` 为当前句在左、辅助行在右。辅助行（下一句或最后一行回退时的上一句）按设置独立降低亮度、缩小字号。布局与样式切换实时写入原生句柄，无需重启。
- 桌面歌词状态由 `src/desktop-lyrics.ts` 的 `DesktopLyricsApi` 统一管理：`isAvailable / getEnabled / setEnabled / toggle / onEnabledChange / onStateChange`。Footer 按钮、设置页开关和托盘复选框都是它的投影，不各自保存状态。
- Footer 按钮通过播放器公开的 `ctx.footerActions.register({ id, icon, label, onClick, pressed, visible })` 注入；不修改播放器源码，也不访问其内部 Store。
- 托盘项通过 `ctx.tray.registerItem({ id, label, type: 'checkbox', checked, onSelect, visible })` 贡献，状态变化用 `ctx.tray.updateItem` 推送；点击回到 `toggle()`。
- 设置页通过 `ctx.settingBindings.bind` 提供实时绑定；manifest 中 `local-lyrics.desktopCaption` 标记 `clientControlled: true`，没有活动绑定时自动隐藏。
- `local-lyrics.offsetSeconds`：默认 `0`，范围 ±30 秒，仍由设置页直接持久化。
- `local-lyrics.lineMode`：`单行`（默认）或 `双行`，单行模式完全保留原有显示与行为。
- `local-lyrics.captionLayout`：`居中`（默认）、`左对齐`、`右对齐`、`左右分离`，仅双行模式生效。
- `local-lyrics.dimNextLine` / `local-lyrics.shrinkNextLine`：默认 `true`，分别控制辅助行的亮度与字号，可独立关闭。
- `local-lyrics.desktopCaption`：默认 `true`，继续作为桌面歌词的唯一持久化键；主动开启时先确认当前行（或空内容）可以写入原生句柄，再用 `ctx.desktop.setSetting()` 持久化并更新开关。设置写入失败时清除预显示。
- 插件激活时通过 `runtimeSnapshot.get()` 恢复持久化开关，并用 `runtimeSnapshot.subscribe()` 同步偏移与显示偏好。桌面歌词可见性仍只由 `DesktopLyricsApi` 写入，快照不覆盖开关状态。
- 所有入口共享同一个 `setEnabled/toggle` 调用；重复设置相同值不会写文件或触发通知，调用串行化，避免快速点击产生竞争。
- Caption 创建/加载失败时 Promise 拒绝，`DesktopLyricsApi` 立即把可用性和开关置为失败态，Footer、托盘和设置页不会显示为已启用。

设置由 KEM 设置页托管。桌面歌词开关走同一个控制器，歌词偏移与双行显示偏好订阅 KEM 快照。

## 7. 生命周期与资源清理

1. 播放器事件订阅、控制器、快照订阅、贡献和桌面句柄均由一次激活管理。部分注册失败时，已取得的资源都会开始清理。
2. 文件 Provider 绑定可选 `librarySource`。服务退出时注销 Provider、清空缓存，并关闭已打开的 Reader。若 `open()` 在退出后完成，立即关闭它返回的 Reader。
3. 播放服务退出时，Cordis 清理歌词客户端的激活。服务恢复后，歌词客户端创建新的控制器和贡献。

## 8. 测试

```sh
# 先构建 dist，再执行插件测试
pnpm run build
node --conditions=browser --test tests/*.test.mjs

# 等价于
pnpm test
```

`tests/host-fixture.mjs` 提供**契约级替身**：`player`、`lyrics`、`librarySource` 三个服务只按公开契约实现（单调时钟锚点、Provider 优先级与 scope 注销、句柄校验），因此本仓库可以脱离播放器仓库独立验证。

测试覆盖 LRC、SYLT、USLT、授权读取、Provider 优先级、时钟与 offset、快速切歌、设置、依赖缺失、真实 Cordis 注入与卸载、构建入口、Footer 按钮/Caption 清理及资源边界。

## 9. 当前边界

- 增强型 LRC 的逐字时间尚未拆成 `words`；标准 LRC 和多时间标签已支持。
- 双行桌面歌词依赖 KEM Caption 的结构化内容扩展（1–2 行、布局与行样式提示）；旧版 KEM 只接受单行字符串，会拒绝双行内容。
- 没有来源选择 UI、在线歌词搜索或自动歌词下载。
- LRC 固定按 UTF-8 读取，不猜测旧代码页；SYLT/USLT 编码由现有 `music-metadata` 处理。
- Provider 超时不能强制终止底层 Promise；查询采用 generation 丢弃旧结果。
- 没有修改 KEM 内核、插件依赖机制或播放器音频引擎。
