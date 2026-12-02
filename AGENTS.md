## Project Configuration

- **Language**: TypeScript
- **Package Manager**: pnpm
- **Add-ons**: Svelte 5, Vite, Tailwind CSS 4, ai-tools

---

You are able to use the Svelte MCP server, where you have access to comprehensive Svelte 5 and SvelteKit documentation. Here's how to use the available tools effectively:

## Available Svelte MCP Tools:

### 1. list-sections

Use this FIRST to discover all available documentation sections. Returns a structured list with titles, use_cases, and paths.
When asked about Svelte or SvelteKit topics, ALWAYS use this tool at the start of the chat to find relevant sections.

### 2. get-documentation

Retrieves full documentation content for specific sections. Accepts single or multiple sections.
After calling the list-sections tool, you MUST analyze the returned documentation sections (especially the use_cases field) and then use the get-documentation tool to fetch ALL documentation sections that are relevant for the user's task.

### 3. svelte-autofixer

Analyzes Svelte code and returns issues and suggestions.
You MUST use this tool whenever writing Svelte code before sending it to the user. Keep calling it until no issues or suggestions are returned.

### 4. playground-link

Generates a Svelte Playground link with the provided code.
After completing the code, ask the user if they want a playground link. Only call this tool after user confirmation and NEVER if code was written to files in your project.

---

## 本仓库约定

- 本仓库是 **KEM 独立歌词插件**（`manifest.json` 的 `id: local-lyrics`），只通过 `player` / `lyrics` / `librarySource` 三个公开服务与 `kem-local-player` 通信。**不要**引入对播放器仓库源码的路径依赖（`../../src/...` 之类）。
- `packages/plugin-api` 是 `@kem/plugin-api` 的**手工同步副本**（仅类型）。改动播放器公开契约后必须同步此副本，并重跑 `pnpm run check` 与 `pnpm test`。
- 测试替身统一放在 `tests/host-fixture.mjs`，只按公开契约实现，不要在测试里复制播放器内部逻辑。
- 歌词时间单位统一为**秒**；偏移遵循 `displayTime = line.at + document.offsetSeconds + userOffsetSeconds`。
- 播放位置只来自 `PlaybackClock`（单调锚点），本地定时器只负责刷新频率，禁止用定时器模拟播放时间。
- 每次歌词请求带 generation token，旧的异步结果必须被丢弃。
- 改动后必须通过：`pnpm run check`（0 error）、`pnpm run build`、`pnpm test`（全部通过）。
- Tailwind 通过 `@reference "tailwindcss"` 在组件作用域内编译，`svelte-check` 对该 at-rule 的告警可忽略。
