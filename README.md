<div align="center">
  <img src="./icon.svg" width="56" height="56" alt="dsh-better-sidebar icon" />
  <h1>dsh-better-sidebar</h1>
  <p><b>A genuinely better sidebar &amp; bottom workbench for DeepSeek Harness — an out-of-the-box dev workbench, deeply customizable with one-click fallback to official tabs</b></p>

  <p>
    <a href="https://www.npmjs.com/package/dsh-better-sidebar"><img alt="npm version" src="https://img.shields.io/npm/v/dsh-better-sidebar" /></a>
    <a href="https://www.npmjs.com/package/dsh-better-sidebar"><img alt="npm downloads" src="https://img.shields.io/npm/dm/dsh-better-sidebar" /></a>
    <a href="https://github.com/omdsh-dev/DSH-better-sidebar/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/omdsh-dev/DSH-better-sidebar/actions/workflows/ci.yml/badge.svg" /></a>
    <a href="https://github.com/omdsh-dev/DSH-better-sidebar/stargazers"><img alt="GitHub stars" src="https://img.shields.io/github/stars/omdsh-dev/DSH-better-sidebar" /></a>
    <a href="https://opensource.org/licenses/MIT"><img alt="License: MIT" src="https://img.shields.io/badge/License-MIT-yellow.svg" /></a>
    <a href="https://www.npmjs.com/package/@deepseek-ai/dsh?activeTab=versions"><img alt="Supported DSH versions: 0.4.0-rc.1+" src="https://img.shields.io/badge/DSH-0.4.0--rc.1%2B-4d6bfe" /></a>
  </p>

  <p>
    🌏 <a href="./README_ZH.md">中文</a> · <a href="./README.md"><b>English</b></a>
  </p>

  <p>
    <a href="#-core-features">Core Features</a> ·
    <a href="#-deep-customization">Customization</a> ·
    <a href="#-installation">Installation</a> ·
    <a href="#-whats-new">What's New</a> ·
    <a href="#-plugin-ecosystem">Ecosystem</a> ·
    <a href="#-faq">FAQ</a>
  </p>
</div>

```sh
dsh plugin --profile web add dsh-better-sidebar@latest   # requires DSH 0.4.0-rc.1+ (Node.js ^24.22.3 || >=26.13.1), then hard-refresh (Cmd/Ctrl+Shift+R)
```

<div align="center">
  <img alt="Better Sidebar v0.35.0 multi-level running subagents and Tasks topology on DSH 0.3.0-rc.1" src="./docs/screenshots/v034/hero-overview.png" width="100%" />
  <sub>Multi-level subagent topology, files & editable previews, Git & commit graph, Clues hub, enhanced Timeline, official Side Chat, and bottom workbench — all isolated per session.</sub>
</div>

---

## ✨ Core Features

### 🗂️ Files & Editable Previews · 🌿 Git & Commit Graph

| **🗂️ Files & Editable Previews** | **🌿 Git & Read-only Commit Graph** |
|---|---|
| <img alt="Files tree with Git colors and live Markdown + Mermaid preview" src="./docs/screenshots/v034/files-editor.png" /> | <img alt="Git Source Control and read-only multi-lane Commit Graph" src="./docs/screenshots/v034/git-graph.png" /> |
| - **Dual file-tree modes**: switch between **Merged** (docked drawer inside the editor) and **Split** (standalone explorer tab).<br/>- **Rich file operations**: Git status colors, live watch, global search, **drag-and-drop upload**, **multi-select zip & download**, right-click **Add to conversation**, and **Open with** external apps.<br/>- **Editable CodeMirror & previews**: edit & save in place, Markdown + Mermaid + outline, HTML sandbox, `.jsonl` cards, paged large-file preview, and universal manual refresh. | - **Resizable Source Control**: Merge / Staged / Changes groups, **discard unstaged changes** in place, repo init, AI commit message generator, and a **this-session AI changes** lens.<br/>- **Read-only Git Graph**: multi-lane branches & tags, non-destructive branch filter (never checks out/fetches), plus click-through **commit file list, revision file content, and diff**. |

### 🧭 Clues Hub & Selection · 🕒 Enhanced Timeline

| **🧭 Clues Hub & Selection** | **🕒 Enhanced Timeline (`@deepseek-ai/dsh-timeline`)** |
|---|---|
| <img alt="Clues Hub with multi-source browser and curated collections" src="./docs/screenshots/v034/clues.png" /> | <img alt="Enhanced Timeline task hierarchy and progress view" src="./docs/screenshots/v034/timeline.png" /> |
| - **Multi-source context hub**: organize **local files, Feishu, and GitHub** into Resources & Collections with persistent floating detail windows.<br/>- **Cross-session `@` mentions & `.cluepack`**: stable tokens usable across sessions and exportable/importable packs.<br/>- **Official quote-pill selection bar**: **Quote / Quote in sidebar / Translate / Edit**, with prompt + quick chips and a diff Reject/Accept flow, never overlapping selected text. | - **In-place upgrade for official Timeline**: keeps all official data, `timeline_*` tools, `TaskDock`, and `/timeline` command (toggleable off anytime).<br/>- **Unified hierarchy & chronicle**: L0 segmented progress & ETA, L1 stages, L2+ serial tree + parallel swimlanes, 2-column chronicle rollups, and `.timeline.json` import/export. |

### 💬 Side Chat · 🧩 Tasks · 🖥️ Bottom Workbench

<div align="center">
  <img alt="Official Side Chat tab with aligned composer actions" src="./docs/screenshots/v034/sidechat.png" width="100%" />
</div>

- **💬 Official Side Chat**: powered by `@deepseek-ai/dsh-client-ui-sidechat` — one-click fork at current progress, host-aligned **New / Switch / Save as new session** composer controls, closing a tab never ends the conversation, and one-click install if missing.

<table>
  <tr>
    <td width="46%" valign="top">
      <img alt="Tasks multi-level subagent topology and background jobs drawer" src="./docs/screenshots/v034/tasks.png" width="100%" />
    </td>
    <td width="54%" valign="top">
      <ul>
        <li><b>🧩 Multi-level Tasks Topology</b>: live <b>Workflow Graph</b> & <b>Tree</b> views for nested subagents, real-time running indicators, auto-fold rules, and an <b>Agent Team</b> board.</li>
        <li><b>Background Jobs</b>: live stdout/stderr output windows, exit codes, and kill confirmation.</li>
        <li><b>Optional <code>dsh-context</code> jumps</b>: one-click diagnostics from agent cards, job windows, and the session header when installed.</li>
      </ul>
    </td>
  </tr>
</table>

<div align="center">
  <img alt="Dual workbench with multi-tab bottom terminal and native right sidebar" src="./docs/screenshots/v034/bottom-workbench.png" width="100%" />
</div>

- **🖥️ Bottom Workbench**: self-drawn bottom panel coexisting with the native right sidebar — drag-to-split panes, multiple terminal tabs per session, fullscreen auto-collapse, and automatic mobile drawer fallback (`<768px`).
- **🖼️ Image Pixel Viewer**: built-in raster image viewer (`png / jpg / jpeg / gif / webp / bmp / ico`, keeping `svg` on the host preview) with cursor-anchored continuous zoom, 25%–3200% zoom menu & fit-to-window, nearest-neighbour rendering at ≥ 100%, pixel grid & pixel-aligned checkerboard above 800%, and native right-click menu pass-through. Enable **Image pixel measurement tools** under **Settings → Side card → Image** (off by default) for live dimensions/coordinates plus **single-axis distance, two-axis distance, and rectangle measurement (width, height, and pixel corners)** with drag-to-move, endpoint/corner handle resizing, edge auto-scroll, per-item erase, and clear all (toggleable off anytime to fall back to the host preview).
- **🪟 macOS-desktop-only "Close Window" button**: a one-click close control at the right end of the session header, beside the bottom-workbench toggle, tucks the window away; rendered only on macOS desktop, absent on Web and on Windows / Linux desktop, which keep their native title bars.

---

## 🎛️ Deep Customization

**BSB (`dsh-better-sidebar`) is built around user choice.** Almost every tab, layout, and workflow behavior can be tailored in **Sidebar Settings**:

- **Customize the Start page**: reorder cards and adjust the sidebar Start page UI to match your daily workflow.
- **Toggle any tab on or off**: if you prefer DSH's stock tab for a given feature, simply disable BSB's version under **Tabs** to fall back seamlessly to the official tab.
- **Per-tab fine-grained settings**: click the **gear icon (⚙️)** next to any tab to tune its behavior — dual file-tree mode (Merged vs Split), file exclude globs, Open-with apps, AI commit model, Tasks auto-fold rules, Enhanced Timeline takeover & default fold level, selection menu actions, and more.

> [!TIP]
> **How to open Sidebar Settings**
> - **Bottom-left `More` → `Settings` → `Side card`**
> - **Sidebar Start page → `More` → `Sidebar settings`**

---

## 🚀 Installation

**Option 1 · In-app UI (recommended)**
- Open **Left sidebar → `Plugins` → `Add plugin` (top-right)**, enter **`dsh-better-sidebar@0.37.0`** (or `dsh-better-sidebar@latest`), and confirm.

**Option 2 · CLI**

```sh
dsh plugin --profile web add dsh-better-sidebar@latest
```

Then **hard-refresh the browser** (`Cmd/Ctrl + Shift + R`). Replace `web` with your profile name if different.

> [!IMPORTANT]
> **Match the plugin version to your DSH host line.**
> - **v0.37.0 requires DSH `0.4.0-rc.1+`** (`engines.dsh: ">=0.4.0-rc.1 <0.5.0"`, Cordis `4.3.0`, Node `^24.22.3 || >=26.13.1`). `v0.36.0` keeps serving DSH `0.3.0-rc.1+`.
> - Hosts on **DSH `0.2.3-alpha.4+`** must pin `dsh-better-sidebar@0.34.0-alpha.4`.
> - Hosts on **DSH `0.2.2-rc.3+`** must pin `dsh-better-sidebar@0.33.0`.
> - A `0.x` semver caret never spans a minor version, so one build serves one host line. Upgrade DSH or pin the exact version from the matrix below.

<details>
<summary><b>📋 Full DSH ↔ Plugin version compatibility matrix</b></summary>

| Your DSH version | Install command |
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
| **0.1.7-rc.1 ~ 0.1.7 stable** | `dsh plugin --profile web add dsh-better-sidebar@0.22.1` |
| 0.1.7-alpha.x | No compatible release — upgrade DSH to `0.1.7-rc.1` first |
| 0.1.6 and earlier (incl. 0.1.5 line) | `dsh plugin --profile web add dsh-better-sidebar@0.19.1` |

Always pin **exact versions** for older hosts (`latest` advances with each new stable).

</details>

<details>
<summary><b>🛠️ Other ways to install & update</b></summary>

**Let DSH install it for you** — paste this prompt into any DSH session:

```text
Install the dsh-better-sidebar plugin (a dual-workbench sidebar for DSH):
1. Confirm DSH is 0.4.0-rc.1 or newer (Node.js 24.22.3+ or 26.13.1+), then run: dsh plugin --profile web add dsh-better-sidebar@0.37.0
2. Remind me to hard-refresh the browser (Cmd/Ctrl+Shift+R) afterwards.
If anything fails, check the FAQ table in https://github.com/omdsh-dev/DSH-better-sidebar README first.
```

**One-line script** — clone this repo and run:
- macOS / Linux / Windows Git Bash: `bash scripts/install.sh 0.37.0`
- Native Windows PowerShell: `./scripts/install.ps1 -Version 0.37.0`

**Updating**: re-run the install command for your host line, then hard-refresh the browser.

</details>

<details id="-faq">
<summary><b>❓ FAQ & Troubleshooting</b></summary>

| Symptom | Cause & fix |
|---|---|
| `Ignored build scripts` error | pnpm 11 blocked a transitive dependency's build script. Run `pnpm approve-builds` in `~/.dsh/profiles/web` — this plugin itself has no build-script dependencies. |
| `minimum release age` / version younger than 24h | The release is less than 24 hours old. Wait 24h or re-run (pnpm auto-adds `minimumReleaseAgeExclude`). |
| "Profile directory not found" | Run `dsh web` once to initialize `~/.dsh/profiles/web`. |
| Host dies on start: `DesktopHostFatalError: … required plugins did not activate / better-sidebar` | Stale `@deepseek-ai/dsh-*` copies in the profile's `package.json` / overrides shadow the host installation. Verify with `node ~/.dsh/profiles/web/node_modules/dsh-better-sidebar/scripts/check-profile-host-tree.mjs ~/.dsh/profiles/web`, remove `@deepseek-ai/dsh-*` from profile `package.json` / overrides, run `pnpm install`, and restart. |
| Tasks tab shows only `Cannot read properties of undefined (reading 'map')` and Retry | Plugin **≤0.30.1** on **DSH 0.2.2+**: `agentTeam` moved `members` to `subagentCatalog`. Upgrade to `v0.33.0` (0.2.2-rc.3+) or `v0.36.0` (0.3.0-rc.1+). See [#1169](https://github.com/omdsh-dev/DSH-better-sidebar/issues/1169). |
| **Two sidebars** on the page | Double mounting. Remove legacy manual `- insert: ... better-sidebar ...` lines from `~/.dsh/profiles/web/cordis.patch.yml`. Aggregate packages mounting under a different id are auto-yielded. |
| Settings values gone after upgrade | Since DSH 0.1.7, preferences live on the plugin's mount row (`better-sidebar`); legacy `settings.yaml` values migrate once on first start without overwriting newer values. |
| Terminal unavailable | Terminals are provided by **DSH itself** (no PTY shipped in this plugin); "host provides no terminal capability" means no terminal controller is mounted in this deployment. |
| `dsh: command not found` | Install DSH first, or run `npx -y --package @deepseek-ai/dsh@0.4.0-rc.1 dsh plugin --profile web add dsh-better-sidebar@0.37.0`. |

</details>

---

## 🆕 What's New

> Full item-by-item history: [CHANGELOG.md](./CHANGELOG.md) (authoritative ZH) · [CHANGELOG_EN.md](./CHANGELOG_EN.md) · [GitHub Releases](https://github.com/omdsh-dev/DSH-better-sidebar/releases)

### v0.37.0 — DSH 0.4 Support · Viewer Recommendations · 3D Model Viewer
- **DSH 0.4 (0.4.0-rc.1) support**: baseline moves to DSH 0.4.0-rc.1 and Node `^24.22.3 || >=26.13.1`; file addresses keep absolute paths per the 0.4 contract, so host-owned formats (PDF, xlsx, docx, …) open again from the file panel.
- **Viewer recommendations**: unsupported files now recommend a matching viewer plugin with one-click install; the previewer catalog adds a 3D model viewer.
- **Also**: the image pixel viewer gains rectangle measurement and linear toolbar scaling; a new background job no longer switches away from the reader's page and keeps the unread dot until viewed; the timeline task progress row loses its hover background; installed clients download single files through the OS share sheet.

### v0.36.0 — Image Pixel Viewer · Markdown Live Mode · Commit-Graph Filters & Repositories
- **Image pixel viewer**: built-in raster image viewer plus optional pixel measurement tools (off by default), zoom / pan / pixel grid, and a centred zoom capsule with an official zoom menu.
- **Markdown live mode**: the editor gains a third "Live" mode where headings, tables, code fences and task lists render in place; preview and edit font sizes are separately adjustable (10–32px).
- **Git & Tasks**: commit-graph rows now show the author and a new author filter; a collapsible Repositories tree; the Tasks graph can pan and zoom and shows each Agent's model.
- **Official side chat**: one-click install now matches the running DSH's official plugin release, and a version mismatch shows a one-click "Reinstall" prompt.

### v0.35.1 — Updated Product Positioning & Package Metadata
- **Unified positioning across npm, GitHub, README, and in-app Plugins page**: repositioned Better Sidebar as a genuinely better, out-of-the-box dev workbench for DeepSeek Harness (deeply customizable with one-click fallback to official tabs), and refreshed `package.json`, `locale/*.json`, and `detail/DETAIL*.md` to match the full v0.35 feature set.

---

## 🔌 Plugin Ecosystem

`ctx.betterSidebar` exposes **7 registration hooks** — `registerTab`, `registerFileViewer`, `registerFileIcon`, `registerFileAction`, `registerTabAction`, `registerTreeToolbarAction`, and `registerTreeDock` — alongside the **`clues`** and **`windows`** client faces. All **7 built-in tabs + 5 built-in viewers** run on the very same public API.

Over **50+ ecosystem plugins** live under the GitHub topic [`dsh-better-sidebar`](https://github.com/topics/dsh-better-sidebar) and the in-app catalog. Full integration guide: **[docs/external-plugin-guide.md](./docs/external-plugin-guide.md)**.

```ts
import type {} from 'dsh-better-sidebar' // augments ctx.betterSidebar types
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
<summary><b>📦 Ecosystem catalog (47 tab plugins · 8 viewer plugins · 5 enhancements)</b></summary>

### 📑 Tab plugins (sidebar pages)

| Plugin | ⭐ | Description |
|---|---|---|
| [ChenRuoT/dsh-sidebar-qa](https://github.com/ChenRuoT/dsh-sidebar-qa) | <img alt="stars" src="https://img.shields.io/github/stars/ChenRuoT/dsh-sidebar-qa?style=flat&color=4d6bfe" /> | Select-to-ask side page: Codex-style side questions / Claude Code `/btw` |
| [fuhefei/dsh-sentinel](https://github.com/fuhefei/dsh-sentinel) | <img alt="stars" src="https://img.shields.io/github/stars/fuhefei/dsh-sentinel?style=flat&color=4d6bfe" /> | Condition-driven wake-up system: file / command / HTTP / process / webhook watchers that wake an agent; dock + sidebar branch + global dashboard |
| [Fisfzy/ego-browser](https://github.com/Fisfzy/ego-browser) | <img alt="stars" src="https://img.shields.io/github/stars/Fisfzy/ego-browser?style=flat&color=4d6bfe" /> | Agent browser: i18n-aware local browser tab (auto-registers a sidebar page when better-sidebar is present, falls back to a floating observer) |
| [jiuge2467/dsh-studio](https://github.com/jiuge2467/dsh-studio) | <img alt="stars" src="https://img.shields.io/github/stars/jiuge2467/dsh-studio?style=flat&color=4d6bfe" /> | Full-stack workbench: multi-source MCP visual debugging hub, visual thinking engine |
| [Iwctwbh/dsh-flowglass](https://github.com/Iwctwbh/dsh-flowglass) | <img alt="stars" src="https://img.shields.io/github/stars/Iwctwbh/dsh-flowglass?style=flat&color=4d6bfe" /> | Flowglass: realtime session flow visualization (messages / tool groups / subagent branches) |
| [FeatherHunter/dsh-mattpocock-skills-deck](https://github.com/FeatherHunter/dsh-mattpocock-skills-deck) | <img alt="stars" src="https://img.shields.io/github/stars/FeatherHunter/dsh-mattpocock-skills-deck?style=flat&color=4d6bfe" /> | Gamified mattpocock/skills task system: fog-of-war map, task bar progression |
| [GULI-lab/DSH-element-source](https://github.com/GULI-lab/DSH-element-source) | <img alt="stars" src="https://img.shields.io/github/stars/GULI-lab/DSH-element-source?style=flat&color=4d6bfe" /> | Click any UI element to jump to its Vue / React / Svelte / Angular source and feed it into the session |
| [Lzh3070/dsh-file-review-tab](https://github.com/Lzh3070/dsh-file-review-tab) | <img alt="stars" src="https://img.shields.io/github/stars/Lzh3070/dsh-file-review-tab?style=flat&color=4d6bfe" /> | File review page: line-level red/green diff + undo + deep links into chat lines |
| [yq04/dsh-git-remotes](https://github.com/yq04/dsh-git-remotes) | <img alt="stars" src="https://img.shields.io/github/stars/yq04/dsh-git-remotes?style=flat&color=4d6bfe" /> | Git remotes page: branches / upstreams / ahead-behind, fetch with prune, ff-only pull, confirmed push |
| [ztyhehe/dsh-better-sidebar-svn](https://github.com/ztyhehe/dsh-better-sidebar-svn) | <img alt="stars" src="https://img.shields.io/github/stars/ztyhehe/dsh-better-sidebar-svn?style=flat&color=4d6bfe" /> | SVN source-control page: status / diff / log / commit / update / revert / conflict resolution, symmetric to the built-in Git panel |
| [Melody-max114/dsh-excel-panel](https://github.com/Melody-max114/dsh-excel-panel) | <img alt="stars" src="https://img.shields.io/github/stars/Melody-max114/dsh-excel-panel?style=flat&color=4d6bfe" /> | Excel editing page: xlsx preview / edit, live formula evaluation, merged cells, save back to the original file |
| [v587d/dsh-anysearch-refs](https://github.com/v587d/dsh-anysearch-refs) | <img alt="stars" src="https://img.shields.io/github/stars/v587d/dsh-anysearch-refs?style=flat&color=4d6bfe" /> | AnySearch result reference cards: query, source digest, keyword highlights |
| [Lukeknow0/dsh-markdown-link-preview](https://github.com/Lukeknow0/dsh-markdown-link-preview) | <img alt="stars" src="https://img.shields.io/github/stars/Lukeknow0/dsh-markdown-link-preview?style=flat&color=4d6bfe" /> | Markdown artifact link preview: click same-origin `.md` outputs in chat to read them in the sidebar |
| [mlosun/dsh-docs-panel](https://github.com/mlosun/dsh-docs-panel) | <img alt="stars" src="https://img.shields.io/github/stars/mlosun/dsh-docs-panel?style=flat&color=4d6bfe" /> | Global docs panel: portable Markdown notes readable from any workspace |
| [tylina/dsh-tylina](https://github.com/tylina/dsh-tylina) | <img alt="stars" src="https://img.shields.io/github/stars/tylina/dsh-tylina?style=flat&color=4d6bfe" /> | Typst document tool: WYSIWYG typesetting for papers, reports, exams, resumes, charts, posters, sheet music, and PPTX-exported slides |
| [lnyuqian/dsh-skill-sidebar](https://github.com/lnyuqian/dsh-skill-sidebar) | <img alt="stars" src="https://img.shields.io/github/stars/lnyuqian/dsh-skill-sidebar?style=flat&color=4d6bfe" /> | Skills panel: scans local skill directories, short action phrases + one-click copy + pinning |
| [g-yixuan/dsh-sidenote](https://github.com/g-yixuan/dsh-sidenote) | <img alt="stars" src="https://img.shields.io/github/stars/g-yixuan/dsh-sidenote?style=flat&color=4d6bfe" /> | Explore side questions, annotate replies, and bring document excerpts and useful Q&A back to the main conversation |
| [OMSociety/dsh-ssh-tunnel](https://github.com/OMSociety/dsh-ssh-tunnel) | <img alt="stars" src="https://img.shields.io/github/stars/OMSociety/dsh-ssh-tunnel?style=flat&color=4d6bfe" /> | Multi-host SSH tunnels + SSH manager page |
| [OMSociety/dsh-git-forge](https://github.com/OMSociety/dsh-git-forge) | <img alt="stars" src="https://img.shields.io/github/stars/OMSociety/dsh-git-forge?style=flat&color=4d6bfe" /> | GitHub / Gitea accounts, project authorization and push policies |
| [YesSanSan/dsh-conversation-outline](https://github.com/YesSanSan/dsh-conversation-outline) | <img alt="stars" src="https://img.shields.io/github/stars/YesSanSan/dsh-conversation-outline?style=flat&color=4d6bfe" /> | Conversation outline page: turn-structured view, one-click jump, LLM one-line titles |
| [Wulabalabo/dsh-sidebar-Explorer-Plus](https://github.com/Wulabalabo/dsh-sidebar-Explorer-Plus) | <img alt="stars" src="https://img.shields.io/github/stars/Wulabalabo/dsh-sidebar-Explorer-Plus?style=flat&color=4d6bfe" /> | File manager page: upload / move / delete / rename / new folder (write operations) |
| [yq04/dsh-turn-review](https://github.com/yq04/dsh-turn-review) | <img alt="stars" src="https://img.shields.io/github/stars/yq04/dsh-turn-review?style=flat&color=4d6bfe" /> | Turn review: review agent changes turn by turn |
| [Ghz114514/dsh-refpics](https://github.com/Ghz114514/dsh-refpics) | <img alt="stars" src="https://img.shields.io/github/stars/Ghz114514/dsh-refpics?style=flat&color=4d6bfe" /> | Pinterest-style reference-image search: masonry flow, sidebar board, download & Eagle favorites |
| [yzlin499/dsh-yzlin499-easy-plugins](https://github.com/yzlin499/dsh-yzlin499-easy-plugins) | <img alt="stars" src="https://img.shields.io/github/stars/yzlin499/dsh-yzlin499-easy-plugins?style=flat&color=4d6bfe" /> | Handy utility bundle (friendly to bare-bones DSH) |
| [dong-victor/dsh-better-sidebar-starter](https://github.com/dong-victor/dsh-better-sidebar-starter) | <img alt="stars" src="https://img.shields.io/github/stars/dong-victor/dsh-better-sidebar-starter?style=flat&color=4d6bfe" /> | Run-configuration page: IDEA-style Run/Debug configs — one-click start, history, WebSocket live logs, parallel instances |
| [baosfeng/my-dsh-plugins](https://github.com/baosfeng/my-dsh-plugins) | <img alt="stars" src="https://img.shields.io/github/stars/baosfeng/my-dsh-plugins?style=flat&color=4d6bfe" /> | Personal plugin collection (`dsh-file-activity`): sidebar file-activity page — read / create / modify history and stats |
| [Hoemr/dsh-better-overleaf](https://github.com/Hoemr/dsh-better-overleaf) | <img alt="stars" src="https://img.shields.io/github/stars/Hoemr/dsh-better-overleaf?style=flat&color=4d6bfe" /> | Overleaf tab: CDP browser login, project switching, local git mirror with two-way sync |
| [Andor-Z/dsh-turn-outline](https://github.com/Andor-Z/dsh-turn-outline) | <img alt="stars" src="https://img.shields.io/github/stars/Andor-Z/dsh-turn-outline?style=flat&color=4d6bfe" /> | Turn-trace page: folds the session by user turns, click any step to jump back to its chat position; zero LLM, read-only |
| [CCColastic/dsh-session-sources](https://github.com/CCColastic/dsh-session-sources) | <img alt="stars" src="https://img.shields.io/github/stars/CCColastic/dsh-session-sources?style=flat&color=4d6bfe" /> | Session Sources: recover images, files, and HTTP/HTTPS links from the current conversation with per-session isolation |
| [lucagiftzek/dsh-artifacts](https://github.com/lucagiftzek/dsh-artifacts) | <img alt="stars" src="https://img.shields.io/github/stars/lucagiftzek/dsh-artifacts?style=flat&color=4d6bfe" /> | Artifacts tab: lists agent-produced files with in-place preview, live reload, version history, and templates |
| [lucagiftzek/dsh-conductor](https://github.com/lucagiftzek/dsh-conductor) | <img alt="stars" src="https://img.shields.io/github/stars/lucagiftzek/dsh-conductor?style=flat&color=4d6bfe" /> | Conductor tab: context meter, `/new` handoff, `/rewind` file & chat rollback, auto-compaction, and inter-chat inbox |
| [lucagiftzek/dsh-mail](https://github.com/lucagiftzek/dsh-mail) | <img alt="stars" src="https://img.shields.io/github/stars/lucagiftzek/dsh-mail?style=flat&color=4d6bfe" /> | Mail tab & tools: IMAP / POP3 / SMTP / OAuth2 accounts, approval-gated drafts, scheduled & bulk sends |
| [lucagiftzek/dsh-phone](https://github.com/lucagiftzek/dsh-phone) | <img alt="stars" src="https://img.shields.io/github/stars/lucagiftzek/dsh-phone?style=flat&color=4d6bfe" /> | Phone tab: SMS, calls, live voicemail transcripts, and Telegram via Twilio / SIP + bundled `phone-hookd` |
| [lucagiftzek/dsh-voice](https://github.com/lucagiftzek/dsh-voice) | <img alt="stars" src="https://img.shields.io/github/stars/lucagiftzek/dsh-voice?style=flat&color=4d6bfe" /> | Voice Reader tab: read-aloud and dictation across 23 TTS / STT providers with per-language voice routing |
| [modusensus/dsh-mneme](https://github.com/modusensus/dsh-mneme) | <img alt="stars" src="https://img.shields.io/github/stars/modusensus/dsh-mneme?style=flat&color=4d6bfe" /> | Mneme Memory Library: offline cross-session memory engine (SQLite + editable Markdown mirror, `autoDream` consolidation) |
| [Awoodwhale/dsh-agent-persona](https://github.com/Awoodwhale/dsh-agent-persona) | <img alt="stars" src="https://img.shields.io/github/stars/Awoodwhale/dsh-agent-persona?style=flat&color=4d6bfe" /> | Agent Personas: workspace- or session-scoped system-prompt personas with exact / prefix / substring / regex matching |
| [kp-z/dsh-plugins](https://github.com/kp-z/dsh-plugins) | <img alt="stars" src="https://img.shields.io/github/stars/kp-z/dsh-plugins?style=flat&color=4d6bfe" /> | `dsh-dev-git-graph`: vscode-git-graph port with full checkout / merge / rebase / push / tag / stash operations |
| [lhh010/dsh-file-trace](https://github.com/lhh010/dsh-file-trace) | <img alt="stars" src="https://img.shields.io/github/stars/lhh010/dsh-file-trace?style=flat&color=4d6bfe" /> | File Trace: records every file read / written / edited by the model with per-file diffs and secret masking |
| [meyaomiao/dsh-github-workbench](https://github.com/meyaomiao/dsh-github-workbench) | <img alt="stars" src="https://img.shields.io/github/stars/meyaomiao/dsh-github-workbench?style=flat&color=4d6bfe" /> | GitHub Workbench: remote repo tree + Issues / PRs / Actions with full write support (create, comment, merge, re-run CI) |
| [KannaKuron/dsh-ide-git](https://github.com/KannaKuron/dsh-ide-git) | <img alt="stars" src="https://img.shields.io/github/stars/KannaKuron/dsh-ide-git?style=flat&color=4d6bfe" /> | IDE Git tool window: branch tree, filtered commit graph, line diffs, merge / rebase / cherry-pick / reset / stash |
| [lpf20200901/dsh-memory-delta](https://github.com/lpf20200901/dsh-memory-delta) | <img alt="stars" src="https://img.shields.io/github/stars/lpf20200901/dsh-memory-delta?style=flat&color=4d6bfe" /> | Memory Delta: differential cross-session memory injection (zero injection when unchanged), review reminders, ranked search |
| [omdsh-dev/dsh-pr-inbox](https://github.com/omdsh-dev/dsh-pr-inbox) | <img alt="stars" src="https://img.shields.io/github/stars/omdsh-dev/dsh-pr-inbox?style=flat&color=4d6bfe" /> | PR Inbox: read-only GitHub PR buckets (authored / awaiting review / merged) using your local `gh` login |
| [meyaomiao/DSH-server-deck](https://github.com/meyaomiao/DSH-server-deck) | <img alt="stars" src="https://img.shields.io/github/stars/meyaomiao/DSH-server-deck?style=flat&color=4d6bfe" /> | Server Deck: host cards with live CPU / memory / disk / latency, one-click xterm.js SSH terminal, `~/.ssh/config` import |
| [xlennart/dsh-side-chat](https://github.com/xlennart/dsh-side-chat) | <img alt="stars" src="https://img.shields.io/github/stars/xlennart/dsh-side-chat?style=flat&color=4d6bfe" /> | Independent native DSH side conversation with standalone split view and optional Better Sidebar page |
| [YZDame/dsh-suhuang-scroll](https://github.com/YZDame/dsh-suhuang-scroll) | <img alt="stars" src="https://img.shields.io/github/stars/YZDame/dsh-suhuang-scroll?style=flat&color=4d6bfe" /> | Suhuang Scroll: connects local Suhuang Scroll Runtime to DSH settings and sidebar for continuous grading controls |
| [Johnblur/dsh-bilingual-reader](https://github.com/Johnblur/dsh-bilingual-reader) | <img alt="stars" src="https://img.shields.io/github/stars/Johnblur/dsh-bilingual-reader?style=flat&color=4d6bfe" /> | Bilingual Reader: native PDF paper reader with context-aware LLM selection translation isolated from main chat |
| [hudsonhou/dsh-zotero-workspace](https://github.com/hudsonhou/dsh-zotero-workspace) | <img alt="stars" src="https://img.shields.io/github/stars/hudsonhou/dsh-zotero-workspace?style=flat&color=4d6bfe" /> | Zotero Workspace: collection tree, server-side search, inline PDF/Markdown reading, and one-click citation insertion |

### 🖼️ Viewer plugins (file viewers)

| Plugin | ⭐ | Description |
|---|---|---|
| [HuanLinOTO/dsh-plugin-better-sidebar-plugin-office](https://github.com/HuanLinOTO/dsh-plugin-better-sidebar-plugin-office) | <img alt="stars" src="https://img.shields.io/github/stars/HuanLinOTO/dsh-plugin-better-sidebar-plugin-office?style=flat&color=4d6bfe" /> | Office trio preview (`.docx` / `.xlsx` / `.pptx`), shipped as a separate slim bundle |
| [HuanLinOTO/dsh-plugin-better-sidebar-plugin-audio](https://github.com/HuanLinOTO/dsh-plugin-better-sidebar-plugin-audio) | <img alt="stars" src="https://img.shields.io/github/stars/HuanLinOTO/dsh-plugin-better-sidebar-plugin-audio?style=flat&color=4d6bfe" /> | Audio preview: zoomable waveform player + realtime spectrum, HTTP Range streaming route, scrubbable at any size |
| [zemul/dsh-video-preview](https://github.com/zemul/dsh-video-preview) | <img alt="stars" src="https://img.shields.io/github/stars/zemul/dsh-video-preview?style=flat&color=4d6bfe" /> | Inline video preview: `.mp4` / `.webm` / `.mov` / `.mkv` / `.avi` with HTTP Range seeking |
| [dong-victor/dsh-better-sidebar-jupyter](https://github.com/dong-victor/dsh-better-sidebar-jupyter) | <img alt="stars" src="https://img.shields.io/github/stars/dong-victor/dsh-better-sidebar-jupyter?style=flat&color=4d6bfe" /> | Runnable `.ipynb` notebook view: lazy Python kernel, streaming output, save-back |
| [AnakinCao/dsh-md-export](https://github.com/AnakinCao/dsh-md-export) | <img alt="stars" src="https://img.shields.io/github/stars/AnakinCao/dsh-md-export?style=flat&color=4d6bfe" /> | Markdown export: one-click export of `.md` (with tables, code blocks, and Mermaid diagrams) to standalone HTML or PDF |
| [AnakinCao/dsh-code-nav](https://github.com/AnakinCao/dsh-code-nav) | <img alt="stars" src="https://img.shields.io/github/stars/AnakinCao/dsh-code-nav?style=flat&color=4d6bfe" /> | Code preview navigator: syntax highlighting, class/method/variable symbol outline with one-click jump, and in-file search |
| [shuuul/dsh-bioviewer](https://github.com/shuuul/dsh-bioviewer) | <img alt="stars" src="https://img.shields.io/github/stars/shuuul/dsh-bioviewer?style=flat&color=4d6bfe" /> | BioViewer: Mol\* molecular viewer (`.pdb` / `.cif` / `.mrc` / `.cmm`, incl. `.gz`) plus BioViewer tab and `bio_open` / `bio_add` tools |
| [pinion05/dsh-3d-viewer](https://github.com/pinion05/dsh-3d-viewer) | <img alt="stars" src="https://img.shields.io/github/stars/pinion05/dsh-3d-viewer?style=flat&color=4d6bfe" /> | 3D model preview: GLB / GLTF / OBJ / STL / PLY / FBX / DAE / 3MF / VOX / PCD / XYZ / 3DS, with orbit/zoom, animation playback, wireframe and grid toggles |

### 🧰 Enhancements & tools

| Plugin | ⭐ | Description |
|---|---|---|
| [eg-bole/dsh-better-sidebar-icons](https://github.com/eg-bole/dsh-better-sidebar-icons) | <img alt="stars" src="https://img.shields.io/github/stars/eg-bole/dsh-better-sidebar-icons?style=flat&color=4d6bfe" /> | VSCode-style file / folder icon theme (vscode-icons port, pure DOM overlay, zero intrusion) |
| [dong-victor/dsh-better-sidebar-terminal-plus](https://github.com/dong-victor/dsh-better-sidebar-terminal-plus) | <img alt="stars" src="https://img.shields.io/github/stars/dong-victor/dsh-better-sidebar-terminal-plus?style=flat&color=4d6bfe" /> | Terminal enhancements: bundled Nerd Font icons, fixed xterm icon rendering, stable terminal cwd |
| [Max-Null/dsh-sidebar-preview-select](https://github.com/Max-Null/dsh-sidebar-preview-select) | <img alt="stars" src="https://img.shields.io/github/stars/Max-Null/dsh-sidebar-preview-select?style=flat&color=4d6bfe" /> | Preview selection boost: select text in the sidebar preview → floating "send to session" |
| [Hoemr/dsh-quicklook](https://github.com/Hoemr/dsh-quicklook) | <img alt="stars" src="https://img.shields.io/github/stars/Hoemr/dsh-quicklook?style=flat&color=4d6bfe" /> | QuickLook-style Space preview: press Space on the active file tab for full-size image / PDF / text |
| [ionaryu/dsh-copy-document](https://github.com/ionaryu/dsh-copy-document) | <img alt="stars" src="https://img.shields.io/github/stars/ionaryu/dsh-copy-document?style=flat&color=4d6bfe" /> | Whole-document copy: one control right of Save puts the entire file on the clipboard (paged above 5 MB), not just what the viewport shows |

</details>

> [!TIP]
> **List your plugin**: tag your repo with the `dsh-better-sidebar` topic to appear on the [topic page](https://github.com/topics/dsh-better-sidebar), then PR a `PluginEntry` into [`src/client/shell/plugins-tabs.ts`](./src/client/shell/plugins-tabs.ts) or [`src/client/shell/plugins-viewers.ts`](./src/client/shell/plugins-viewers.ts) to join the in-app recommended catalog.

---

## 📚 Reference

<details>
<summary><b>⌨️ Keyboard Shortcuts</b></summary>

| Action | Keys |
|---|---|
| Save editor | `Ctrl/Cmd + S` |
| Find / replace in file | `Ctrl/Cmd + F` |
| Find next / previous | `Ctrl/Cmd + G` / `Shift + Ctrl/Cmd + G` |
| Select next occurrence | `Ctrl/Cmd + D` |
| Git commit | `Ctrl + Enter` |
| Close tab | Middle-click |
| Split / merge panes | Drag a tab to a pane edge / center |
| Reference a file in composer | Hover a tree row → `@file` button (or right-click → **Add to conversation**) |

</details>

<details>
<summary><b>🔐 Security & Known Limitations</b></summary>

- Routes sit behind DSH's Host-header & `connection.admit` trust fence (same as `/api`); `fs.write` is atomic and preserves original encoding & EOL; git runs strictly via CLI and never modifies user identity.
- ⚠️ **Since v0.23.0, `/sidebar/api/fs.*` routes perform no workspace-containment check**: they can read/write any path accessible to the host OS user — callers must not treat these routes as workspace-fenced.
- HTML previews render inside an **opaque-origin sandboxed iframe** serving relative CSS, JS, JSON, fonts, and WebAssembly; sandbox relaxations are opt-in per feature in Settings (off by default, with explicit warnings).
- Built-in Git has no remote `push` / `pull` / `fetch` (see ecosystem plugins like `dsh-git-remotes` / `dsh-ide-git`); the file tree watches **expanded** directories only; Markdown preview renders the saved file on disk.
- Read-only document previews (spreadsheets / PDF / images / Office) are provided by DSH's own previewers and follow the host version; the browser view exists in the desktop profile only.
- Unsaved drafts always prompt before closing a tab, deleting a file, or refreshing; saving after external disk modification is rejected rather than silently overwritten.
- On mobile (`<768px`), the bottom panel merges its tabs into the right sidebar's full-width drawer.

</details>

<details>
<summary><b>🛠️ Development & Build</b></summary>

```sh
pnpm install      # @deepseek-ai/* devDependencies resolve directly from npm
pnpm typecheck && pnpm lint && pnpm build && pnpm test
make check        # aggregate quality gate (matches CI)
make mount        # real-host mount smoke: build + pack → pnpm test:mount
```

**Architecture**: single npm package split into domain-organized halves — `src/shared/`, `src/host/`, and `src/client/<domain>/`, with domain-mirrored `tests/`. Heavy package-local chunks (`client.editor`, `client.mermaid`, `client.terminal`, `client.locale`) load on demand through DSH's module system, sharing `client.locales`; repository rules live in [`AGENTS.md`](./AGENTS.md) and [`docs/development.md`](./docs/development.md).

Windows / Linux / macOS supported; zero native dependencies — requires Node `^24.22.3 || >=26.13.1` + pnpm ≥ 10.

</details>

---

## 💬 Community

QQ group: **577011007**

<div align="center">
  <img width="220" alt="WeChat group QR" src="https://github.com/user-attachments/assets/62b8f6e7-c00a-4ae2-853b-ab332a459e9c" />
  <img width="220" alt="QQ group QR" src="https://github.com/user-attachments/assets/9be34629-26ef-4537-aad4-1393c147f81c" />
</div>

## 🤝 Contributing

- **Code changes go through PRs**: branch from `dev` (`feat/*` / `fix/*`) → `gh pr create`; run `pnpm typecheck && pnpm lint && pnpm build && pnpm test` (or `make check`) before submitting.
- **List an ecosystem plugin**: add the `dsh-better-sidebar` repo topic + PR an entry into [`src/client/shell/plugins-tabs.ts`](./src/client/shell/plugins-tabs.ts) / [`src/client/shell/plugins-viewers.ts`](./src/client/shell/plugins-viewers.ts).
- Full engineering rules: [`AGENTS.md`](./AGENTS.md) · [`docs/development.md`](./docs/development.md).

## 👥 Contributors

<a href="https://github.com/omdsh-dev/DSH-better-sidebar/graphs/contributors">
  <img src="https://contrib.rocks/image?repo=omdsh-dev/DSH-better-sidebar" alt="Contributors" />
</a>

Unreleased cycle text ledger: [CONTRIBUTORS.md](./CONTRIBUTORS.md).

## 🔗 Friends

- [dsh-tianshu-tui](https://github.com/huiliyi37/dsh-tianshu-tui): interactive terminal UI plugin for DeepSeek Harness with TDD and evidence-gate workflows
- [dsh-TUI](https://github.com/ccch1mneyyy/dsh-TUI): Claude Code-style fullscreen terminal plugin — pixel-whale header, streaming thoughts, context progress bar + TPS gauge
- [dshfind plugin store](https://dshfind.com/zh/plugins): third-party plugin market — public repos under the `dsh-plugin` topic, synced daily
- [DeepSeek Harness Desktop Tauri](https://github.com/hairyf/deepseek-harness-desktop): Tauri desktop build — 5MB installer, zero setup, plugins preinstalled
- [DeepSeek Harness Desktop](https://github.com/anywhere-labs/deepseek-harness-desktop): modern desktop app — start and manage local Harness services without configuring Node.js; [website](https://www.dshdesktop.cn)

---

<div align="center">
  <sub>MIT License · Built for the <a href="https://github.com/deepseek-ai/deepseek-harness">DeepSeek Harness</a> ecosystem · discover more plugins under <a href="https://github.com/topics/dsh-better-sidebar">topic dsh-better-sidebar</a></sub>
</div>
