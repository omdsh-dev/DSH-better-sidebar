<div align="center">
  <img src="./icon.svg" width="56" height="56" alt="dsh-better-sidebar 图标" />
  <h1>dsh-better-sidebar</h1>
  <p><b>真正更好用的 DeepSeek Harness 侧边栏与底部面板——开箱即用的全能开发工作台，高度可自定义，任意标签页随时退回官方版</b></p>

  <p>
    <a href="https://www.npmjs.com/package/dsh-better-sidebar"><img alt="npm version" src="https://img.shields.io/npm/v/dsh-better-sidebar" /></a>
    <a href="https://www.npmjs.com/package/dsh-better-sidebar"><img alt="npm downloads" src="https://img.shields.io/npm/dm/dsh-better-sidebar" /></a>
    <a href="https://github.com/omdsh-dev/DSH-better-sidebar/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/omdsh-dev/DSH-better-sidebar/actions/workflows/ci.yml/badge.svg" /></a>
    <a href="https://github.com/omdsh-dev/DSH-better-sidebar/stargazers"><img alt="GitHub stars" src="https://img.shields.io/github/stars/omdsh-dev/DSH-better-sidebar" /></a>
    <a href="https://opensource.org/licenses/MIT"><img alt="License: MIT" src="https://img.shields.io/badge/License-MIT-yellow.svg" /></a>
    <a href="https://www.npmjs.com/package/@deepseek-ai/dsh?activeTab=versions"><img alt="支持的 DSH 版本：0.4.0-rc.1+" src="https://img.shields.io/badge/DSH-0.4.0--rc.1%2B-4d6bfe" /></a>
  </p>

  <p>
    🌏 <a href="./README_ZH.md"><b>中文</b></a> · <a href="./README.md">English</a>
  </p>

  <p>
    <a href="#-核心功能">核心功能</a> ·
    <a href="#-高度自定义">高度自定义</a> ·
    <a href="#-安装与版本匹配">安装与版本</a> ·
    <a href="#-最近更新">最近更新</a> ·
    <a href="#-插件生态">插件生态</a> ·
    <a href="#-常见问题">常见问题</a>
  </p>
</div>

```sh
dsh plugin --profile web add dsh-better-sidebar@latest   # 要求 DSH 0.4.0-rc.1+（Node.js ^24.22.3 || >=26.13.1），装完按 Cmd/Ctrl+Shift+R 硬刷新
```

<div align="center">
  <img alt="Better Sidebar v0.35.0 在 DSH 0.3.0-rc.1 上的多层级运行中子代理与任务拓扑" src="./docs/screenshots/v034/hero-overview.png" width="100%" />
  <sub>多层级子代理任务拓扑、双模式文件树与可编辑预览、Git 与提交图、线索收集、增强时间线、官方侧边对话与底部工作台——按会话完全隔离。</sub>
</div>

---

## ✨ 核心功能

### 🗂️ 文件管理与可编辑预览 · 🌿 Git 与提交图

| **🗂️ 文件管理与可编辑预览** | **🌿 Git 与只读提交图** |
|---|---|
| <img alt="带 Git 着色的文件树与实时 Markdown + Mermaid 预览" src="./docs/screenshots/v034/files-editor.png" /> | <img alt="Git 源代码管理与多泳道只读提交图" src="./docs/screenshots/v034/git-graph.png" /> |
| - **两种文件树模式**：支持 **合并模式**（编辑器内嵌侧边文件树抽屉）与 **分栏模式**（独立文件树页签），设置中随时切换。<br/>- **完整文件操作**：Git 着色、实时 watch、全局搜索、**拖拽上传文件/文件夹**、**多选打包压缩下载（Zip）**、右键 **添加到对话** 与外部应用 **打开方式**。<br/>- **可编辑 CodeMirror 与全格式预览**：就地编辑保存、Markdown + Mermaid + 目录、HTML 沙箱、`.jsonl` 卡片、大文件分页预览与全预览器手动刷新。 | - **可拖动源代码管理**：Merge / Staged / Changes 分组、未暂存行原位 **放弃更改**、初始化仓库、AI 生成提交信息，以及 **本轮 AI 改动** 视角。<br/>- **只读 Git Graph**：多泳道分支与 tag 徽章、不切分支的纯筛选器，点击任意提交可直看 **改动文件清单、该版本文件内容与 Diff**。 |

### 🧭 线索收集与划选 · 🕒 增强版时间线

| **🧭 线索收集与划选** | **🕒 增强版时间线（`@deepseek-ai/dsh-timeline`）** |
|---|---|
| <img alt="线索收集中心：多来源资源浏览与资料包管理" src="./docs/screenshots/v034/clues.png" /> | <img alt="增强版时间线：统一任务层级与进度视图" src="./docs/screenshots/v034/timeline.png" /> |
| - **多来源上下文中心**：统一归档 **本地文件、飞书与 GitHub** 资料及资料包，配备可记忆位置与尺寸的统一浮窗。<br/>- **跨会话 `@` 引用与 `.cluepack`**：稳定 token 跨会话通用，支持按包或单条导出/导入分享。<br/>- **官方引用 pill 划选操作**：**引用 / 侧栏引用 / 翻译 / 编辑**，编辑支持描述输入与快捷 Chip 后以 diff 拒绝/接受，自动避让拖拽选区不遮字。 | - **原位增强官方时间线**：完整保留官方数据源、`timeline_*` 工具、`TaskDock` 与 `/timeline` 命令（设置中可随时关闭恢复官方界面）。<br/>- **统一层级与时间脉络**：L0 分段进度与剩余预估、L1 阶段、L2+ 串行树 + 并行泳道、双栏周期报告汇总与 `.timeline.json` 导入导出。 |

### 💬 侧边对话 · 🧩 任务管理 · 🖥️ 底部工作台

<div align="center">
  <img alt="基于官方侧边对话插件的侧边对话页与对齐的 composer 控件" src="./docs/screenshots/v034/sidechat.png" width="100%" />
</div>

- **💬 官方侧边对话**：基于 `@deepseek-ai/dsh-client-ui-sidechat`——点击直接从当前进度分叉、输入框左侧集成与宿主对齐的 **新建 / 切换 / 保存为新会话**、关页签不结束对话、未安装时一键安装启用。

<table>
  <tr>
    <td width="46%" valign="top">
      <img alt="任务管理：多层级运行中子代理拓扑图与后台任务抽屉" src="./docs/screenshots/v034/tasks.png" width="100%" />
    </td>
    <td width="54%" valign="top">
      <ul>
        <li><b>🧩 多层级任务拓扑</b>：支持 <b>工作流图</b> 与 <b>树视图</b>，实时展示多级嵌套子代理的运行状态与工具进度，支持自动折叠与 <b>Agent Team</b> 任务板。</li>
        <li><b>后台任务抽屉</b>：集中查看实时 stdout/stderr 输出窗、退出码与二次确认终止。</li>
        <li><b>可选 <code>dsh-context</code> 诊断跳转</b>：安装后在代理节点卡、后台任务窗与会话顶栏一键直达上下文视图。</li>
      </ul>
    </td>
  </tr>
</table>

<div align="center">
  <img alt="双工作台布局：多终端底部面板与原生右侧栏并存" src="./docs/screenshots/v034/bottom-workbench.png" width="100%" />
</div>

- **🖥️ 底部工作台**：自绘底部面板与原生右侧栏同时展开——支持拖拽分栏、单会话多终端页签、右侧栏全屏自动收起，移动端（`<768px`）自动合并为全宽抽屉。
- **🖼️ 图片像素查看器**：内置光栅图片查看器（`png / jpg / jpeg / gif / webp / bmp / ico`，`svg` 保留宿主预览），支持光标中心连续缩放、25% ~ 3200% 倍率菜单与适应窗口、放大 ≥ 100% 最近邻像素渲染、> 800% 像素网格与对齐透明棋盘格、右键透传宿主菜单；在 **设置 → 侧边卡片 → 图片** 开启「图片像素测距工具」后，可常驻显示图片尺寸与悬停像素坐标，并使用**单轴测距、双轴测距、矩形测量（宽 × 高与起止像素坐标）**，支持拖边框/线段移动、拖端点/四角手柄调尺寸、画布边缘自动滚动、单条删除与一键清空（可在设置中关闭查看器回退宿主预览）。
- **🪟 macOS 桌面版「关闭窗口」按钮**：会话头右排（底部工作台开关旁）新增一键关闭窗口按钮，点击把窗口收到后台；仅在 macOS 桌面版显示，Web 与 Windows / Linux 桌面不显示（它们保留原生标题栏）。

---

## 🎛️ 高度自定义

**BSB（`dsh-better-sidebar`）一直遵循支持用户高度自定义的设计理念。** 你可以在侧边栏设置中按自己的工作习惯自由定制每一项界面与行为：

- **自定义开始页**：自由调整侧边栏开始页的卡片显示顺序与 UI 布局。
- **自由开关任意标签页**：在「标签页」中可以随时关闭你觉得 BSB 做得不够好的标签页，无缝回退使用 DSH 官方 Tab。
- **逐标签页精细配置**：点击每个标签页旁边的 **设置按钮（⚙️）**，即可精细调整各自行为（如文件树合并/分栏模式、文件排除规则、打开方式、AI 提交模型、任务自动展开/折叠、增强时间线开关与默认折叠等级、划选菜单项排序等）。

> [!TIP]
> **侧边栏设置可通过以下任意入口进入：**
> - **左下角更多 → 设置 → 侧边卡片**
> - **侧边栏主页 → 更多 → 侧边栏设置**

---

## 🚀 安装与版本匹配

**方式一 · 客户端界面安装（推荐）**
- 打开 **左侧边栏 → `插件` → 右上角「添加插件」**，输入 **`dsh-better-sidebar@0.37.0`**（或 `dsh-better-sidebar@latest`）即可安装。

**方式二 · 命令行安装**

```sh
dsh plugin --profile web add dsh-better-sidebar@latest
```

装完按 **Cmd/Ctrl + Shift + R** 硬刷新浏览器即可（命令行中的 `web` 换成你实际使用的 profile 名）。

> [!IMPORTANT]
> **插件版本必须与 DSH 宿主线严格匹配：**
> - **v0.37.0 要求 DSH `0.4.0-rc.1+`**（`engines.dsh: ">=0.4.0-rc.1 <0.5.0"`，Cordis `4.3.0`，Node `^24.22.3 || >=26.13.1`）。`v0.36.0` 继续服务 DSH `0.3.0-rc.1+`。
> - **DSH `0.2.3-alpha.4+`** 请固定 `dsh-better-sidebar@0.34.0-alpha.4`。
> - **DSH `0.2.2-rc.3+`** 请固定上一稳定版 `dsh-better-sidebar@0.33.0`。
> - `0.x` 的 semver caret 不会跨 minor 版本，一个构建只服务一条宿主线。请升级 DSH 或按下方矩阵显式固定版本。

<details>
<summary><b>📋 完整 DSH ↔ 插件版本对照矩阵</b></summary>

| 你的 DSH 版本 | 安装命令 |
| --- | --- |
| **0.4.0-rc.1+** | `dsh plugin --profile web add dsh-better-sidebar@0.37.0` |
| **0.3.0-rc.1+** | `dsh plugin --profile web add dsh-better-sidebar@0.36.0` |
| **0.2.3-alpha.4+** | `dsh plugin --profile web add dsh-better-sidebar@0.34.0-alpha.4` |
| **0.2.3-alpha.3** | `dsh plugin --profile web add dsh-better-sidebar@0.34.0-alpha.3` |
| **0.2.2-rc.3+** | `dsh plugin --profile web add dsh-better-sidebar@0.33.0` |
| **0.2.2-rc.2** | `dsh plugin --profile web add dsh-better-sidebar@0.32.1` |
| **0.2.2-rc.1** | `dsh plugin --profile web add dsh-better-sidebar@0.32.0` |
| **0.2.1-rc.1 ~ 0.2.1-rc.5** | `dsh plugin --profile web add dsh-better-sidebar@0.28.2` |
| **0.2.1-alpha.5** | `dsh plugin --profile web add dsh-better-sidebar@0.28.0-alpha.0` |
| **0.2.0-rc.2** | `dsh plugin --profile web add dsh-better-sidebar@0.26.1` |
| **0.2.0-rc.1** | `dsh plugin --profile web add dsh-better-sidebar@0.24.1` |
| **0.1.7-rc.1 ~ 0.1.7 正式版** | `dsh plugin --profile web add dsh-better-sidebar@0.22.1` |
| 0.1.7-alpha.x | 没有可装版本——请先升级 DSH 到 `0.1.7-rc.1` |
| 0.1.6 及更早（含 0.1.5 线） | `dsh plugin --profile web add dsh-better-sidebar@0.19.1` |

旧宿主一律写**精确版本号**（`latest` 会随新正式版前移）。

</details>

<details>
<summary><b>🛠️ 其他安装与更新方式</b></summary>

**让 DSH 自己装**——把下面这段提示词发给任意一个 DSH 会话：

```text
帮我安装 dsh-better-sidebar 插件（DSH 双工作台侧边栏），步骤：
1. 先确认 DSH 为 0.4.0-rc.1 或更新版本（Node.js 24.22.3+ 或 26.13.1+），再执行：dsh plugin --profile web add dsh-better-sidebar@0.37.0
2. 完成后提醒我硬刷新浏览器（Cmd/Ctrl+Shift+R）
遇到报错先查 https://github.com/omdsh-dev/DSH-better-sidebar README 的常见问题表。
```

**一键脚本**——克隆本仓库后执行：
- macOS / Linux / Windows Git Bash：`bash scripts/install.sh 0.37.0`
- Windows 原生 PowerShell：`./scripts/install.ps1 -Version 0.37.0`

**更新**：重跑对应宿主线的安装命令，然后硬刷新浏览器即可。

</details>

<details id="-常见问题">
<summary><b>❓ 常见问题（FAQ）</b></summary>

| 现象 | 原因与解决 |
|---|---|
| 报 `Ignored build scripts` | pnpm 11 拦截了某个传递依赖的构建脚本。在 `~/.dsh/profiles/web` 下执行 `pnpm approve-builds` 放行即可——本插件自身无构建脚本依赖。 |
| 报 `minimum release age` / 版本不足 24h | 该版本发布不足 24 小时。稍等或重跑一次（pnpm 会自动补 `minimumReleaseAgeExclude`）。 |
| 报「找不到 profile 目录」 | 先执行一次 `dsh web` 初始化 `~/.dsh/profiles/web`。 |
| 启动即崩：`DesktopHostFatalError: … required plugins did not activate / better-sidebar` | profile 里残留了旧版 `@deepseek-ai/dsh-*` 副本抢先解析导致混版。用随包体检脚本确认：`node ~/.dsh/profiles/web/node_modules/dsh-better-sidebar/scripts/check-profile-host-tree.mjs ~/.dsh/profiles/web`，从 profile 的 `package.json` / overrides 移除 `@deepseek-ai/dsh-*` 后在该目录 `pnpm install` 并重启。 |
| 任务管理整页报 `Cannot read properties of undefined (reading 'map')` | 插件 **≤0.30.1** 装在 **DSH 0.2.2+** 上的已知不兼容（`agentTeam` 移除了 `members`）。请升级到 `v0.33.0`（0.2.2-rc.3+）或 `v0.36.0`（0.3.0-rc.1+）。见 [#1169](https://github.com/omdsh-dev/DSH-better-sidebar/issues/1169)。 |
| 页面出现**两个侧边栏** | 双挂载。删掉 `~/.dsh/profiles/web/cordis.patch.yml` 里旧的手动 `- insert: ... better-sidebar ...` 行；聚合包以不同 id 挂载时会自动退让。 |
| 升级后设置页的值去哪了 | DSH 0.1.7 起偏好存在 profile 挂载行（`better-sidebar`）上，首次启动会自动一次性回迁旧 `settings.yaml` 且不覆盖新值。 |
| 终端无法使用 | 终端由 **DSH 自身**提供（插件不自带 PTY）；底部终端提示「宿主未提供终端能力」代表当前部署未挂载终端控制器。 |
| 提示 `dsh: command not found` | 先安装 DSH，或用 `npx -y --package @deepseek-ai/dsh@0.4.0-rc.1 dsh plugin --profile web add dsh-better-sidebar@0.37.0`。 |

</details>

---

## 🆕 最近更新

> 完整逐项记录：[CHANGELOG.md](./CHANGELOG.md)（中文权威） · [CHANGELOG_EN.md](./CHANGELOG_EN.md) · [GitHub Releases](https://github.com/omdsh-dev/DSH-better-sidebar/releases)

### v0.37.0 — DSH 0.4 适配 · 预览插件推荐 · 3D 模型查看
- **DSH 0.4（0.4.0-rc.1）适配**：基线抬到 DSH 0.4.0-rc.1 与 Node `^24.22.3 || >=26.13.1`；文件地址按 0.4 契约保留绝对路径，从文件面板打开 PDF、xlsx、docx 等宿主自有格式恢复正常。
- **预览插件推荐**：打开不支持的格式时按文件类型推荐对应预览插件，可一键安装启用；预览插件目录新增 3D 模型查看器。
- **其他**：图片像素查看器新增矩形测量与窄栏工具栏线性缩放；后台任务不再把已展开的侧边栏切走并保留未读红点；移除时间线任务进度行的悬停底色；装机版单文件下载改用系统分享面板。

### v0.36.0 — 图片像素查看器 · Markdown 实时模式 · 提交图筛选与储存库
- **图片像素查看器**：内置光栅图片查看器与像素测距工具（默认关闭），支持缩放 / 平移 / 像素网格，底部缩放胶囊居中并带官方倍率菜单。
- **Markdown 实时模式**：编辑器新增「预览 / 实时 / 编辑」三态，标题、表格、代码块和任务列表可就地渲染；预览 / 编辑字号独立可调（10–32px）。
- **Git 与任务管理**：提交图新增作者列与提交人筛选，新增可折叠的「储存库」树；任务图可平移缩放并显示各 Agent 的模型。
- **官方侧边对话**：一键安装改为匹配运行中 DSH 的官方插件版本；版本不匹配时直接提示「请重装」并可一键重装。

### v0.35.1 — 全渠道品牌介绍与插件元数据更新
- **统一 npm / GitHub / README / 客户端插件页介绍口径**：明确 **better**-sidebar「开箱即用的全能开发工作台、高度可自定义、任意标签页随时退回官方版」定位，并同步更新 `package.json`、`locale/*.json` 与 `detail/DETAIL*.md` 以覆盖 v0.35 全套功能。

---

## 🔌 插件生态

`ctx.betterSidebar` 向所有插件开放 **7 个注册扩展点**——`registerTab`、`registerFileViewer`、`registerFileIcon`、`registerFileAction`、`registerTabAction`、`registerTreeToolbarAction`、`registerTreeDock`，并暴露 **`clues`** 与 **`windows`** 客户端服务面。内置 **7 个 Tab + 5 个文件预览器** 与第三方插件走完全一致的公开 API。

GitHub topic [`dsh-better-sidebar`](https://github.com/topics/dsh-better-sidebar) 与设置页内置目录已汇聚 **50+ 生态插件**；完整接入指南见 **[docs/external-plugin-guide.md](./docs/external-plugin-guide.md)**。

```ts
import type {} from 'dsh-better-sidebar' // 触发 ctx.betterSidebar 类型合并
export const inject = ['betterSidebar']

export function apply(ctx: Context) {
  ctx.effect(() => ctx.betterSidebar.registerTab({
    id: 'my-plugin:db',
    title: 'Database',
    component: ({ scope }) => <DbView sessionId={scope.sessionId} />,
  }))
}
```

<details>
<summary><b>📦 生态插件目录（47 个 Tab 插件 · 8 个预览插件 · 5 个增强工具）</b></summary>

### 📑 Tab 插件（注册侧边栏页面）

| 插件 | ⭐ | 简介 |
|---|---|---|
| [ChenRuoT/dsh-sidebar-qa](https://github.com/ChenRuoT/dsh-sidebar-qa) | <img alt="stars" src="https://img.shields.io/github/stars/ChenRuoT/dsh-sidebar-qa?style=flat&color=4d6bfe" /> | 划选追问侧边页：类 Codex 侧边提问 / Claude Code `/btw` |
| [fuhefei/dsh-sentinel](https://github.com/fuhefei/dsh-sentinel) | <img alt="stars" src="https://img.shields.io/github/stars/fuhefei/dsh-sentinel?style=flat&color=4d6bfe" /> | 条件驱动唤醒系统：文件 / 命令 / HTTP / 进程 / Webhook 监视，到点唤醒 agent；dock + 侧栏分支 + 全局仪表盘 |
| [Fisfzy/ego-browser](https://github.com/Fisfzy/ego-browser) | <img alt="stars" src="https://img.shields.io/github/stars/Fisfzy/ego-browser?style=flat&color=4d6bfe" /> | Agent 浏览器：i18n 感知的本机浏览器 Tab（装了 better-sidebar 自动注册侧边栏页，未装回退浮动浮窗观察） |
| [jiuge2467/dsh-studio](https://github.com/jiuge2467/dsh-studio) | <img alt="stars" src="https://img.shields.io/github/stars/jiuge2467/dsh-studio?style=flat&color=4d6bfe" /> | 全栈增强工作台：多源 MCP 可视化调试中枢、视觉思考引擎 |
| [Iwctwbh/dsh-flowglass](https://github.com/Iwctwbh/dsh-flowglass) | <img alt="stars" src="https://img.shields.io/github/stars/Iwctwbh/dsh-flowglass?style=flat&color=4d6bfe" /> | 流镜 Flowglass：会话流程图实时可视化（消息 / 工具组 / 子代理分支） |
| [FeatherHunter/dsh-mattpocock-skills-deck](https://github.com/FeatherHunter/dsh-mattpocock-skills-deck) | <img alt="stars" src="https://img.shields.io/github/stars/FeatherHunter/dsh-mattpocock-skills-deck?style=flat&color=4d6bfe" /> | mattpocock/skills 游戏化任务系统：地图拨迷雾、任务栏推进 |
| [GULI-lab/DSH-element-source](https://github.com/GULI-lab/DSH-element-source) | <img alt="stars" src="https://img.shields.io/github/stars/GULI-lab/DSH-element-source?style=flat&color=4d6bfe" /> | 点击页面任意 UI 元素直达 Vue / React / Svelte / Angular 源码并送入会话 |
| [Lzh3070/dsh-file-review-tab](https://github.com/Lzh3070/dsh-file-review-tab) | <img alt="stars" src="https://img.shields.io/github/stars/Lzh3070/dsh-file-review-tab?style=flat&color=4d6bfe" /> | 文件改动审查页：行级红绿 diff + 撤销 + chat 行深链 |
| [yq04/dsh-git-remotes](https://github.com/yq04/dsh-git-remotes) | <img alt="stars" src="https://img.shields.io/github/stars/yq04/dsh-git-remotes?style=flat&color=4d6bfe" /> | Git 远程页：分支 / 上游 / ahead-behind，fetch 可 prune、ff-only pull、确认后 push |
| [ztyhehe/dsh-better-sidebar-svn](https://github.com/ztyhehe/dsh-better-sidebar-svn) | <img alt="stars" src="https://img.shields.io/github/stars/ztyhehe/dsh-better-sidebar-svn?style=flat&color=4d6bfe" /> | SVN 源码管理页：status / diff / log / commit / update / revert / 冲突解决，与内置 Git 面板对称 |
| [Melody-max114/dsh-excel-panel](https://github.com/Melody-max114/dsh-excel-panel) | <img alt="stars" src="https://img.shields.io/github/stars/Melody-max114/dsh-excel-panel?style=flat&color=4d6bfe" /> | Excel 编辑页：xlsx 预览 / 编辑、公式实时计算、合并单元格、保存回原文件 |
| [v587d/dsh-anysearch-refs](https://github.com/v587d/dsh-anysearch-refs) | <img alt="stars" src="https://img.shields.io/github/stars/v587d/dsh-anysearch-refs?style=flat&color=4d6bfe" /> | AnySearch 搜索结果引用卡片：搜索词、来源摘要、关键词高亮 |
| [Lukeknow0/dsh-markdown-link-preview](https://github.com/Lukeknow0/dsh-markdown-link-preview) | <img alt="stars" src="https://img.shields.io/github/stars/Lukeknow0/dsh-markdown-link-preview?style=flat&color=4d6bfe" /> | Markdown 产物链接预览：点击聊天中的同源 `.md` 输出文件，直接在侧边栏阅读 |
| [mlosun/dsh-docs-panel](https://github.com/mlosun/dsh-docs-panel) | <img alt="stars" src="https://img.shields.io/github/stars/mlosun/dsh-docs-panel?style=flat&color=4d6bfe" /> | 全局文档面板：随身 Markdown 笔记，任何工作区随时可读 |
| [tylina/dsh-tylina](https://github.com/tylina/dsh-tylina) | <img alt="stars" src="https://img.shields.io/github/stars/tylina/dsh-tylina?style=flat&color=4d6bfe" /> | Typst 文档编辑工具：WYSIWYG 编辑排版论文、报告、试卷、简历、图表、海报、乐谱和 PPTX 导出的 Slides |
| [lnyuqian/dsh-skill-sidebar](https://github.com/lnyuqian/dsh-skill-sidebar) | <img alt="stars" src="https://img.shields.io/github/stars/lnyuqian/dsh-skill-sidebar?style=flat&color=4d6bfe" /> | 技能面板：扫描本机技能目录，4-6 字功能短语 + 一键复制调用 + 置顶 |
| [g-yixuan/dsh-sidenote](https://github.com/g-yixuan/dsh-sidenote) | <img alt="stars" src="https://img.shields.io/github/stars/g-yixuan/dsh-sidenote?style=flat&color=4d6bfe" /> | 侧边聊、划选批注，把文档摘录和有用的问答带回主对话 |
| [OMSociety/dsh-ssh-tunnel](https://github.com/OMSociety/dsh-ssh-tunnel) | <img alt="stars" src="https://img.shields.io/github/stars/OMSociety/dsh-ssh-tunnel?style=flat&color=4d6bfe" /> | 多主机 SSH 隧道 + SSH 管理器页 |
| [OMSociety/dsh-git-forge](https://github.com/OMSociety/dsh-git-forge) | <img alt="stars" src="https://img.shields.io/github/stars/OMSociety/dsh-git-forge?style=flat&color=4d6bfe" /> | GitHub / Gitea 账号、项目授权与推送策略 |
| [YesSanSan/dsh-conversation-outline](https://github.com/YesSanSan/dsh-conversation-outline) | <img alt="stars" src="https://img.shields.io/github/stars/YesSanSan/dsh-conversation-outline?style=flat&color=4d6bfe" /> | 对话大纲页：按轮次结构化展示、一键跳转、LLM 一句话标题 |
| [Wulabalabo/dsh-sidebar-Explorer-Plus](https://github.com/Wulabalabo/dsh-sidebar-Explorer-Plus) | <img alt="stars" src="https://img.shields.io/github/stars/Wulabalabo/dsh-sidebar-Explorer-Plus?style=flat&color=4d6bfe" /> | 文件管理页：上传 / 移动 / 删除 / 重命名 / 新建文件夹（补全写操作） |
| [yq04/dsh-turn-review](https://github.com/yq04/dsh-turn-review) | <img alt="stars" src="https://img.shields.io/github/stars/yq04/dsh-turn-review?style=flat&color=4d6bfe" /> | 本轮审查：逐回合审查 agent 改动 |
| [Ghz114514/dsh-refpics](https://github.com/Ghz114514/dsh-refpics) | <img alt="stars" src="https://img.shields.io/github/stars/Ghz114514/dsh-refpics?style=flat&color=4d6bfe" /> | Pinterest 风格参考图搜索：瀑布流、侧栏画板、下载与 Eagle 收藏 |
| [yzlin499/dsh-yzlin499-easy-plugins](https://github.com/yzlin499/dsh-yzlin499-easy-plugins) | <img alt="stars" src="https://img.shields.io/github/stars/yzlin499/dsh-yzlin499-easy-plugins?style=flat&color=4d6bfe" /> | 实用小工具集（毛坯房 DSH 友好） |
| [dong-victor/dsh-better-sidebar-starter](https://github.com/dong-victor/dsh-better-sidebar-starter) | <img alt="stars" src="https://img.shields.io/github/stars/dong-victor/dsh-better-sidebar-starter?style=flat&color=4d6bfe" /> | 运行配置页：IDEA 式 Run/Debug 配置——一键启动、历史保存、WebSocket 实时日志、多实例并行 |
| [baosfeng/my-dsh-plugins](https://github.com/baosfeng/my-dsh-plugins) | <img alt="stars" src="https://img.shields.io/github/stars/baosfeng/my-dsh-plugins?style=flat&color=4d6bfe" /> | 个人多插件合集（`dsh-file-activity`）：侧边栏文件活动页——文件读取 / 新增 / 修改历史与统计 |
| [Hoemr/dsh-better-overleaf](https://github.com/Hoemr/dsh-better-overleaf) | <img alt="stars" src="https://img.shields.io/github/stars/Hoemr/dsh-better-overleaf?style=flat&color=4d6bfe" /> | Overleaf 标签页：直连 CDP 浏览器登录、项目切换、本地 git 镜像与双向同步 |
| [Andor-Z/dsh-turn-outline](https://github.com/Andor-Z/dsh-turn-outline) | <img alt="stars" src="https://img.shields.io/github/stars/Andor-Z/dsh-turn-outline?style=flat&color=4d6bfe" /> | 轮次轨迹页：按用户轮次折叠会话，点击任意步骤跳回对话原位；零 LLM、只读 |
| [CCColastic/dsh-session-sources](https://github.com/CCColastic/dsh-session-sources) | <img alt="stars" src="https://img.shields.io/github/stars/CCColastic/dsh-session-sources?style=flat&color=4d6bfe" /> | 会话资料：按会话隔离恢复图片、文件与 HTTP/HTTPS 链接，支持预览、下载与再次附加 |
| [lucagiftzek/dsh-artifacts](https://github.com/lucagiftzek/dsh-artifacts) | <img alt="stars" src="https://img.shields.io/github/stars/lucagiftzek/dsh-artifacts?style=flat&color=4d6bfe" /> | Artifacts 产物页：集中预览 agent 生成的文件，支持实时重载、版本历史与模板库 |
| [lucagiftzek/dsh-conductor](https://github.com/lucagiftzek/dsh-conductor) | <img alt="stars" src="https://img.shields.io/github/stars/lucagiftzek/dsh-conductor?style=flat&color=4d6bfe" /> | Conductor 指挥台：上下文用量表、`/new` 交接上下文、`/rewind` 对话与文件回退、自动压缩与跨会话信箱 |
| [lucagiftzek/dsh-mail](https://github.com/lucagiftzek/dsh-mail) | <img alt="stars" src="https://img.shields.io/github/stars/lucagiftzek/dsh-mail?style=flat&color=4d6bfe" /> | 邮件页与工具：IMAP / POP3 / SMTP / OAuth2 账号、待审批草稿、定时与批量发送 |
| [lucagiftzek/dsh-phone](https://github.com/lucagiftzek/dsh-phone) | <img alt="stars" src="https://img.shields.io/github/stars/lucagiftzek/dsh-phone?style=flat&color=4d6bfe" /> | 电话与短信页：接入 Twilio / SIP + 内置 `phone-hookd`，支持通话、短信、实时语音信箱转写与 Telegram |
| [lucagiftzek/dsh-voice](https://github.com/lucagiftzek/dsh-voice) | <img alt="stars" src="https://img.shields.io/github/stars/lucagiftzek/dsh-voice?style=flat&color=4d6bfe" /> | 语音朗读页：支持 23 家 TTS / STT 供应商、按语种路由音色与逐词高亮朗读 |
| [modusensus/dsh-mneme](https://github.com/modusensus/dsh-mneme) | <img alt="stars" src="https://img.shields.io/github/stars/modusensus/dsh-mneme?style=flat&color=4d6bfe" /> | 记忆库（Mneme）：离线跨会话记忆引擎（SQLite + 可编辑 Markdown 镜像、`autoDream` 后台巩固） |
| [Awoodwhale/dsh-agent-persona](https://github.com/Awoodwhale/dsh-agent-persona) | <img alt="stars" src="https://img.shields.io/github/stars/Awoodwhale/dsh-agent-persona?style=flat&color=4d6bfe" /> | Agent 人设：按工作区或会话分发 system prompt 人设，支持精确 / 前缀 / 包含 / 正则匹配 |
| [kp-z/dsh-plugins](https://github.com/kp-z/dsh-plugins) | <img alt="stars" src="https://img.shields.io/github/stars/kp-z/dsh-plugins?style=flat&color=4d6bfe" /> | `dsh-dev-git-graph`：vscode-git-graph 移植提交图，支持完整 checkout / merge / rebase / push / tag / stash |
| [lhh010/dsh-file-trace](https://github.com/lhh010/dsh-file-trace) | <img alt="stars" src="https://img.shields.io/github/stars/lhh010/dsh-file-trace?style=flat&color=4d6bfe" /> | 文件追踪：记录模型读取/写入/编辑的每个文件，按文件查看逐行 diff 与敏感内容脱敏 |
| [meyaomiao/dsh-github-workbench](https://github.com/meyaomiao/dsh-github-workbench) | <img alt="stars" src="https://img.shields.io/github/stars/meyaomiao/dsh-github-workbench?style=flat&color=4d6bfe" /> | GitHub 工作台：远端仓库树 + Issues / PRs / Actions 全写操作（新建、评论、合并、重跑 CI） |
| [KannaKuron/dsh-ide-git](https://github.com/KannaKuron/dsh-ide-git) | <img alt="stars" src="https://img.shields.io/github/stars/KannaKuron/dsh-ide-git?style=flat&color=4d6bfe" /> | IDE Git 工具窗口：分支树、多维筛选提交图、逐行 diff、合并 / 变基 / 优选 / 重置 / 贮藏 |
| [lpf20200901/dsh-memory-delta](https://github.com/lpf20200901/dsh-memory-delta) | <img alt="stars" src="https://img.shields.io/github/stars/lpf20200901/dsh-memory-delta?style=flat&color=4d6bfe" /> | 增量记忆（Memory Delta）：跨会话差异注入（无变化零注入）、到期复核提醒与相关度检索 |
| [omdsh-dev/dsh-pr-inbox](https://github.com/omdsh-dev/dsh-pr-inbox) | <img alt="stars" src="https://img.shields.io/github/stars/omdsh-dev/dsh-pr-inbox?style=flat&color=4d6bfe" /> | PR 收件箱：按「我提的 / 待我审 / 我合并的」三桶查看当前仓库 GitHub PR，复用本机 `gh` 登录 |
| [meyaomiao/DSH-server-deck](https://github.com/meyaomiao/DSH-server-deck) | <img alt="stars" src="https://img.shields.io/github/stars/meyaomiao/DSH-server-deck?style=flat&color=4d6bfe" /> | 服务器甲板：主机状态卡片（CPU/内存/磁盘/延迟）、一键 xterm.js SSH 终端与 `~/.ssh/config` 导入 |
| [xlennart/dsh-side-chat](https://github.com/xlennart/dsh-side-chat) | <img alt="stars" src="https://img.shields.io/github/stars/xlennart/dsh-side-chat?style=flat&color=4d6bfe" /> | 独立原生侧边对话插件，支持独立分屏与可选接入 Better Sidebar 页签 |
| [YZDame/dsh-suhuang-scroll](https://github.com/YZDame/dsh-suhuang-scroll) | <img alt="stars" src="https://img.shields.io/github/stars/YZDame/dsh-suhuang-scroll?style=flat&color=4d6bfe" /> | 苏黄共阅：把本地 Suhuang Scroll Runtime 接入 DSH 设置与侧边栏，支持模型配置与连续阅卷控制 |
| [Johnblur/dsh-bilingual-reader](https://github.com/Johnblur/dsh-bilingual-reader) | <img alt="stars" src="https://img.shields.io/github/stars/Johnblur/dsh-bilingual-reader?style=flat&color=4d6bfe" /> | 双语论文阅读：侧边栏原生 PDF 阅读 + 上下文感知 LLM 划词翻译，完全隔离主对话 |
| [hudsonhou/dsh-zotero-workspace](https://github.com/hudsonhou/dsh-zotero-workspace) | <img alt="stars" src="https://img.shields.io/github/stars/hudsonhou/dsh-zotero-workspace?style=flat&color=4d6bfe" /> | Zotero 文献工作台：集合树、服务端检索、侧栏直读 PDF/Markdown 并一键插入文献引用与路径 |

### 🖼️ 预览插件（注册文件预览器）

| 插件 | ⭐ | 简介 |
|---|---|---|
| [HuanLinOTO/dsh-plugin-better-sidebar-plugin-office](https://github.com/HuanLinOTO/dsh-plugin-better-sidebar-plugin-office) | <img alt="stars" src="https://img.shields.io/github/stars/HuanLinOTO/dsh-plugin-better-sidebar-plugin-office?style=flat&color=4d6bfe" /> | Office 三件套预览（`.docx` / `.xlsx` / `.pptx`），独立 bundle 瘦身主体 |
| [HuanLinOTO/dsh-plugin-better-sidebar-plugin-audio](https://github.com/HuanLinOTO/dsh-plugin-better-sidebar-plugin-audio) | <img alt="stars" src="https://img.shields.io/github/stars/HuanLinOTO/dsh-plugin-better-sidebar-plugin-audio?style=flat&color=4d6bfe" /> | 音频预览：可缩放波形播放器 + 实时频谱，HTTP Range 流式媒体路由，任意大小可拖进度 |
| [zemul/dsh-video-preview](https://github.com/zemul/dsh-video-preview) | <img alt="stars" src="https://img.shields.io/github/stars/zemul/dsh-video-preview?style=flat&color=4d6bfe" /> | 视频内联预览：`.mp4` / `.webm` / `.mov` / `.mkv` / `.avi`，HTTP Range 拖进度条 |
| [dong-victor/dsh-better-sidebar-jupyter](https://github.com/dong-victor/dsh-better-sidebar-jupyter) | <img alt="stars" src="https://img.shields.io/github/stars/dong-victor/dsh-better-sidebar-jupyter?style=flat&color=4d6bfe" /> | `.ipynb` 可运行 Notebook 视图：懒启动 Python kernel、流式输出、保存回写 |
| [AnakinCao/dsh-md-export](https://github.com/AnakinCao/dsh-md-export) | <img alt="stars" src="https://img.shields.io/github/stars/AnakinCao/dsh-md-export?style=flat&color=4d6bfe" /> | Markdown 导出：一键将当前 `.md`（含表格/代码块/Mermaid）渲染为独立 HTML 或打印导出 PDF |
| [AnakinCao/dsh-code-nav](https://github.com/AnakinCao/dsh-code-nav) | <img alt="stars" src="https://img.shields.io/github/stars/AnakinCao/dsh-code-nav?style=flat&color=4d6bfe" /> | 代码预览导航：语法高亮、类/方法/变量符号大纲一键跳转与文件内高亮查找 |
| [shuuul/dsh-bioviewer](https://github.com/shuuul/dsh-bioviewer) | <img alt="stars" src="https://img.shields.io/github/stars/shuuul/dsh-bioviewer?style=flat&color=4d6bfe" /> | BioViewer 分子预览：基于 Mol\* 预览 PDB / mmCIF / MRC 密度图 / `.cmm`（含 `.gz`），附带工作区页签与 `bio_open` / `bio_add` 工具 |
| [pinion05/dsh-3d-viewer](https://github.com/pinion05/dsh-3d-viewer) | <img alt="stars" src="https://img.shields.io/github/stars/pinion05/dsh-3d-viewer?style=flat&color=4d6bfe" /> | 3D 模型预览：GLB / GLTF / OBJ / STL / PLY / FBX / DAE / 3MF / VOX / PCD / XYZ / 3DS，支持轨道缩放、动画播放、线框与网格切换 |

### 🧰 增强与工具

| 插件 | ⭐ | 简介 |
|---|---|---|
| [eg-bole/dsh-better-sidebar-icons](https://github.com/eg-bole/dsh-better-sidebar-icons) | <img alt="stars" src="https://img.shields.io/github/stars/eg-bole/dsh-better-sidebar-icons?style=flat&color=4d6bfe" /> | VSCode 风格文件 / 文件夹图标主题（vscode-icons 移植，纯 DOM 覆盖零侵入） |
| [dong-victor/dsh-better-sidebar-terminal-plus](https://github.com/dong-victor/dsh-better-sidebar-terminal-plus) | <img alt="stars" src="https://img.shields.io/github/stars/dong-victor/dsh-better-sidebar-terminal-plus?style=flat&color=4d6bfe" /> | 终端增强：内嵌 Nerd Font 图标字体、修复 xterm 图标渲染、稳定终端 cwd |
| [Max-Null/dsh-sidebar-preview-select](https://github.com/Max-Null/dsh-sidebar-preview-select) | <img alt="stars" src="https://img.shields.io/github/stars/Max-Null/dsh-sidebar-preview-select?style=flat&color=4d6bfe" /> | 预览划选增强：侧边栏预览里划选文本 → 浮动「发送到会话」 |
| [Hoemr/dsh-quicklook](https://github.com/Hoemr/dsh-quicklook) | <img alt="stars" src="https://img.shields.io/github/stars/Hoemr/dsh-quicklook?style=flat&color=4d6bfe" /> | QuickLook 式空格预览：活动文件标签页按 Space 全尺寸查看图片 / PDF / 文本 |
| [ionaryu/dsh-copy-document](https://github.com/ionaryu/dsh-copy-document) | <img alt="stars" src="https://img.shields.io/github/stars/ionaryu/dsh-copy-document?style=flat&color=4d6bfe" /> | 整篇复制：在「保存」右侧加一个按钮，把整个文件（超过 5 MB 自动分页）一次性复制到剪贴板，而不是只复制当前可见部分 |

</details>

> [!TIP]
> **上架你的插件**：给仓库打上 `dsh-better-sidebar` topic 即可出现在 [topic 页](https://github.com/topics/dsh-better-sidebar)；再向 [`src/client/shell/plugins-tabs.ts`](./src/client/shell/plugins-tabs.ts) 或 [`src/client/shell/plugins-viewers.ts`](./src/client/shell/plugins-viewers.ts) 提一条 `PluginEntry` PR，即可进入设置页内置推荐目录。

---

## 📚 更多参考

<details>
<summary><b>⌨️ 快捷键</b></summary>

| 操作 | 按键 |
|---|---|
| 保存编辑 | `Ctrl/Cmd + S` |
| 文件内查找 / 替换 | `Ctrl/Cmd + F` |
| 查找下一个 / 上一个 | `Ctrl/Cmd + G` / `Shift + Ctrl/Cmd + G` |
| 选中下一个相同片段 | `Ctrl/Cmd + D` |
| Git 提交 | `Ctrl + Enter` |
| 关闭 Tab | 鼠标中键 |
| 拆分 / 合并分栏 | 拖 Tab 到分栏边缘 / 中间 |
| 引用文件到输入框 | 悬浮行尾 `@文件` 按钮（或右键 → **添加到对话**） |

</details>

<details>
<summary><b>🔐 安全与已知限制</b></summary>

- 路由受 Host 头与 `connection.admit` 信任围栏保护（与 `/api` 一致）；`fs.write` 原子写盘并保持原有编码与换行符；git 只调用 CLI，绝不修改用户身份配置。
- ⚠️ **v0.23.0 起 `/sidebar/api/fs.*` 路由不做工作区包含检查**：可读写宿主操作系统用户有权访问的任意路径——调用方不得将这些路由视为工作区沙箱接口。
- HTML 预览在 **不透明源沙箱 iframe** 中渲染，相对引用的 CSS、JS、JSON、字体与 WebAssembly 按内容类型返回；设置页可按功能放宽沙箱（默认关闭，附带风险提示）。
- 内置 Git 不含远端 `push` / `pull` / `fetch`（可用生态插件 `dsh-git-remotes` / `dsh-ide-git` 补全）；文件树仅 watch **已展开**目录；Markdown 预览渲染的是磁盘已保存内容。
- 只读文档预览（表格 / PDF / 图片 / Office）由 DSH 自带预览器负责并随宿主版本演进；浏览器视图仅在 desktop profile 存在。
- 未保存草稿在关闭页签 / 删除文件 / 刷新前都会二次确认；磁盘被外部改动后再保存会被拒绝，不会静默覆盖。
- 移动端（`<768px`）无底部面板，其页签自动并入右侧栏全宽抽屉。

</details>

<details>
<summary><b>🛠️ 开发与构建</b></summary>

```sh
pnpm install      # @deepseek-ai/* devDependencies 直接从 npm 解析
pnpm typecheck && pnpm lint && pnpm build && pnpm test
make check        # 聚合质量门禁（对齐 CI）
make mount        # 真机挂载冒烟：build + pack → pnpm test:mount
```

**架构**：单 npm 包、按领域分层的双半结构——`src/shared/`、`src/host/`、`src/client/<domain>/`，测试按同领域归类在 `tests/`。重型依赖以 DSH 的 package-local chunk（`client.editor` / `client.mermaid` / `client.terminal` / `client.locale`）按需懒加载，并共享 `client.locales`。仓库规范见 [`AGENTS.md`](./AGENTS.md) · [`docs/development.md`](./docs/development.md)。

支持 Windows / Linux / macOS；零原生依赖，仅需 Node `^24.22.3 || >=26.13.1` + pnpm ≥ 10。

</details>

---

## 💬 社区

推荐添加 QQ 群：**577011007**

<div align="center">
  <img width="220" alt="微信群二维码" src="https://github.com/user-attachments/assets/62b8f6e7-c00a-4ae2-853b-ab332a459e9c" />
  <img width="220" alt="QQ群二维码" src="https://github.com/user-attachments/assets/9be34629-26ef-4537-aad4-1393c147f81c" />
</div>

## 🤝 参与贡献

- **代码改动走 PR**：从 `dev` 切 `feat/*` / `fix/*` 分支开发 → `gh pr create`；提交前跑 `pnpm typecheck && pnpm lint && pnpm build && pnpm test`（或 `make check`）。
- **收录生态插件**：给仓库打 `dsh-better-sidebar` topic + 向 [`src/client/shell/plugins-tabs.ts`](./src/client/shell/plugins-tabs.ts) / [`src/client/shell/plugins-viewers.ts`](./src/client/shell/plugins-viewers.ts) 提 PR。
- 完整开发与发版规范见 [`AGENTS.md`](./AGENTS.md) · [`docs/development.md`](./docs/development.md)。

## 👥 贡献者

<a href="https://github.com/omdsh-dev/DSH-better-sidebar/graphs/contributors">
  <img src="https://contrib.rocks/image?repo=omdsh-dev/DSH-better-sidebar" alt="贡献者" />
</a>

当前未发布批次的文字清单：[CONTRIBUTORS.md](./CONTRIBUTORS.md)。

## 🔗 友情链接

- [dsh-tianshu-tui](https://github.com/huiliyi37/dsh-tianshu-tui)：DeepSeek Harness 交互式终端 UI 插件，增加 TDD 与证据门等工作流
- [dsh-TUI](https://github.com/ccch1mneyyy/dsh-TUI)：Claude Code 风格全屏交互终端插件——像素鲸鱼顶栏、思考流式展开、上下文进度条 + TPS 仪表
- [dshfind 插件超市](https://dshfind.com/zh/plugins)：三方插件市场——GitHub topic `dsh-plugin` 下的公开仓库清单，每日同步
- [DeepSeek Harness Desktop Tauri](https://github.com/hairyf/deepseek-harness-desktop)：Tauri 桌面版——5MB 安装包、零环境配置、预置插件开箱即用
- [DeepSeek Harness Desktop](https://github.com/anywhere-labs/deepseek-harness-desktop)：现代化桌面端——无需配置 Node.js 即可启动和管理本地 Harness 服务；[官网](https://www.dshdesktop.cn)

---

<div align="center">
  <sub>MIT License · Built for the <a href="https://github.com/deepseek-ai/deepseek-harness">DeepSeek Harness</a> ecosystem · 在 <a href="https://github.com/topics/dsh-better-sidebar">topic dsh-better-sidebar</a> 发现更多生态插件</sub>
</div>
