# local-lyrics 独立插件

本仓库是独立的 KEM 客户端插件（`kem.id: local-lyrics`），负责歌词解析、Provider 注册、同步、歌词页面和桌面 Caption。它只通过公开 API 访问 `local-player`，不导入播放器的 `src/core`、Store 或内部 Track。

## 1. 目录与依赖

```text
kem-local-player-lyrics/
├── package.json             # KEM manifest、配置和依赖
├── host.mjs                 # KEM API v1 必需的 Host 入口；本插件无 Host 业务
├── vite.config.ts           # 独立 ESM 客户端构建
├── src/
│   ├── client.ts            # inject、NavRail、footer、桌面 Caption
│   ├── plugin.ts            # Provider 注册和插件运行时
│   ├── controller.ts        # 歌词加载、竞争保护和同步状态
│   ├── sync.ts              # PlaybackClock 推算与当前行/逐字定位
│   ├── settings.ts          # KEM 配置读取
│   ├── runtime.ts           # 页面到插件运行时的单例引用
│   ├── LyricsPage.svelte     # 滚动、高亮、点击跳转和错误状态
│   ├── LyricsFooter.svelte   # 常驻当前歌词
│   └── lyrics/              # LRC、内嵌歌词、Provider 和授权读取
├── packages/plugin-api/      # 公开类型契约（与 kem-local-player 同步）
├── examples/minimal-client.ts
├── docs/local-lyrics.md
└── tests/
```

```text
KEM / Cordis
  └─ local-player  ── provides ──> player, lyrics, librarySource
        ▲                                │ inject
        └── requires: local-player ── local-lyrics
```

加载顺序是播放器先于歌词插件，卸载顺序相反。依赖缺失时，歌词插件保持未激活，不执行 `apply`。

真实 manifest 依赖声明：

```json
{
  "kem": {
    "id": "local-lyrics",
    "apiVersion": 1,
    "host": "./host.mjs",
    "client": {
      "root": "./dist",
      "entry": "./client.js",
      "requires": ["local-player"]
    }
  }
}
```

### 与播放器仓库的关系

`packages/plugin-api` 是 `@kem/plugin-api` 的本地副本，**只含类型**，编译后被完全擦除（构建产物中不出现该裸导入）。它与 `kem-local-player` 仓库中的同名包保持同步：播放器侧新增或修改公开契约后，需同步更新此副本并重跑本仓库的类型检查与测试。

插件与播放器之间没有源码级依赖，`kem.client.requires: ["local-player"]` 是运行时的插件依赖声明。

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

在 KEM「插件 → 导入本地插件」中选择生成的 tgz。发布包必须包含 `dist/client.js`、整个 `dist/chunks/` 和 `host.mjs`。`local-player` 必须已安装并启用。

## 3. Provider 与来源优先级

插件在自身 Cordis Fiber 上注册三个 Provider：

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

- **LRC**：支持 `[mm:ss]`、`[mm:ss.xx]`、`[mm:ss.xxx]`、多时间标签、`[offset:±ms]`、元数据标签、BOM 和 CR/LF/CRLF；时间排序，纯文本使用 `timed: false`。文件上限 512 KiB，分块读取，UTF-8 解码。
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

- 播放器自身的 `PlayerFooter` 内部歌词行已移除，由本插件独立的 footer surface 显示当前行。
- NavRail「歌词」页面提供滚动定位、当前行/逐字高亮、加载中、无歌词、失败重试和点击 seek。
- 桌面歌词使用 KEM 已有 `kemDesktop.contributions` Caption bridge，每行文字、点击穿透；本插件拥有独立 scope，不占用播放器托盘 scope。
- `local-lyrics.offsetSeconds`：默认 `0`，范围 ±30 秒。
- `local-lyrics.desktopCaption`：默认 `true`，保持迁移前始终显示 Caption 的行为。

设置由 KEM 设置页持久化，通过常驻 footer 的 contribution snapshot 应用，无需打开歌词页面。

## 7. 生命周期与资源清理

1. Provider 和播放器事件订阅都绑定到歌词插件 Fiber。
2. 停用歌词插件：移除导航项、footer，停止控制器定时器，清空 Caption 后关闭独立 scope，注销 Provider，清空内嵌缓存。
3. 停用播放器：Cordis 先卸载依赖它的歌词插件，再撤销 `librarySource`、`lyrics`、`player`。
4. 每个 Reader 在 `finally` 或 scope 中关闭；`close()` 幂等，卸载后不接受新操作。
5. 模块内 runtime 引用只服务本插件的页面，不挂到 `window`/`globalThis`，卸载时清空。

## 8. 测试

```sh
# 先构建 dist，再执行插件测试
pnpm run build
node --conditions=browser --test tests/*.test.mjs

# 等价于
pnpm test
```

`tests/host-fixture.mjs` 提供**契约级替身**：`player`、`lyrics`、`librarySource` 三个服务只按公开契约实现（单调时钟锚点、Provider 优先级与 scope 注销、句柄校验），因此本仓库可以脱离播放器仓库独立验证。

测试覆盖 LRC、SYLT、USLT、授权读取、Provider 优先级、时钟与 offset、快速切歌、设置、依赖缺失、真实 Cordis 注入与卸载、构建入口、NavRail/footer/Caption 清理及资源边界。

## 9. 当前边界

- 增强型 LRC 的逐字时间尚未拆成 `words`；标准 LRC 和多时间标签已支持。
- 桌面能力是 KEM 当前的单行 Caption，不是新建多行桌面歌词窗口。
- 没有来源选择 UI、在线歌词搜索或自动歌词下载。
- LRC 固定按 UTF-8 读取，不猜测旧代码页；SYLT/USLT 编码由现有 `music-metadata` 处理。
- Provider 超时不能强制终止底层 Promise；查询采用 generation 丢弃旧结果。
- `packages/plugin-api` 是手工同步的副本，播放器侧契约变更不会自动传播到这里。
- 没有修改 KEM 内核、插件依赖机制或播放器音频引擎。
