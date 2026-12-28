# 开发规范

> [AGENTS.md](../AGENTS.md) 的红线在这里展开成可执行细则。按子系统运行时该跑哪些测试、跨平台要注意什么，也都在本文。

## 1. 总则

- **KISS / YAGNI**：用最简单的可行方案。不为投机需求加抽象、配置项或兼容层；单次使用的 helper 不要抽成独立概念。
- **修根因**：把坏值追到被违反的假设上，不打只盖住症状的补丁。
- **边界校验一次**：输入在拥有它的那一层校验一遍，进到内层就当已成立，不要层层重查。
- **测试钉行为**：新用例要在去掉修复后变红；不要复刻实现逻辑当断言，也不要为了让测试过而放宽到失去意义。
- **提交前自查**：git status 干净无多余文件；改动有对应的 spec；用户可见变更按[发版手册](release.md#pending)新增中英文日志文件。

## 2. 构建与打包

### 构建纯度

client bundle 禁止 **value-import** `@dsh-external/*` 或非白名单的 `@deepseek-ai/*`（tsdown.config.ts 拦截）。`import type {}` 会被擦除，不触发。跨插件交互一律走 `ctx.betterSidebar`。

### 懒加载 chunk

重依赖在 `lib/client.<name>.js`（editor / mermaid / locale / terminal），由 DSH 的 package-local chunk 路由按需下发；核心和 UI chunk 通过宿主模块系统的 `require.async('./client.<name>.js')` 请求。**核心 bundle 禁止静态 import `src/client/chunks/*`**。

核心与调用 `t()` 的 UI chunk 同步依赖 `lib/client.locales.js`（`require('./client.locales.js')`），共享同一个 locales 模块实例；`lib/client.js` 的注册在 `deps` 中声明它，UI chunk 的注册也在 `deps` 中声明。不要把这个运行模块重新内联进任一个 chunk。

chunk 名的真源是 `src/shared/client-chunks.ts`：

1. `LAZY_CHUNK_NAMES` -> `lib/client.<name>.js`
2. `SHARED_LOCALE_CHUNK` -> `lib/client.locales.js`
3. tsdown.config.ts、package.json 的 files、artifact tests 从同一组常量派生；`src/client/shell/chunk-loader.ts` 的 `loadHostChunk` 为 DSH 的静态 scanner 保留 literal specifier，并由 `LAZY_CHUNK_NAMES` 做允许列表，artifact tests 固定四个分支的对应关系

## 3. 客户端

### i18n

- 词典在 betterSidebar 命名空间；词典只覆盖宿主官方语言：zh / en 在共享 locales chunk 中静态内置，ja / de / es / fr / pt / ru 在 src/client/locales/*.ts（懒加载 `locale` chunk）。**新增 zh key 必须同步 en 与这 6 份词典**，key 集与占位符由 tests/contracts/locales.spec.ts 守护。
- 渲染 MarkdownText 一律经 `markdownTextProps()`（src/client/editor/markdown-labels.tsx），它负责必填的 labels 嵌套结构；漏传会回退硬编码中文。

### 皮肤契约与统一 UI

- 视觉值只用 `--dsw-alias-*` / `--dsw-font-*` / `--ds-*` 令牌，**零硬编码颜色**；插件没有任何豁免面（含每个 tab glyph 与设置页图标）。tests/contracts/theme.spec.ts 与[指南 §12](external-plugin-guide.md) 共同守护。
- 对话框、下拉菜单、弹出菜单与选项卡一律经 `src/client/ui/` 套件（`Dialog` / `SelectMenu` / `Menu` / `MenuSurface` / `Tabs` / `ActionButton` / `IconButton` / `TextInput` / `TextArea` / `SearchField`）；流内表面保持纯平面（`box-shadow: none` 或 `inset` 边线），仅浮层/弹出层允许使用 `--dsw-shadow-lv2/lv3` 或 `--ds-sidebar-shadow-floating/popover`，由 `tests/contracts/ui-consistency.spec.ts` 守护。
- 改样式要同步更新指南里对应的接口说明。

### 图标

- 宿主 `Icon<Name>Regular` / `Icon<Name>Medium` 的默认 size 是 **16**；要 14px 必须显式 `size={14}`（漏传是静默变大 2px，typecheck 拦不住）。导入面由 tests/contracts/primitives-exports.spec.ts 守护。
- **设置页导航图标走宿主的 settings.section.icon 插槽**：注册时 id 必须等于 settings.section 的 id；宿主按 owner props 的 size 要一个正方形图标并用 currentColor 着色，未注册时保留自己的默认图标。**不要**再用「按文字标记导航行 + CSS 遮罩盖住默认图标」的做法——宿主给图标加了外层容器后遮盖会失效，表现为一行两个图标（v0.30.1 修的就是这个）。

### 文件 / 文件夹图标

回退链：具体 names/exts → catch-all（`exts: []`）→ 宿主 `FileTypeIcon`。`exts: []` 会接管**所有未命中行**，只想补几个类型就用 names/exts 精确声明。

### 接入 API 即文档

src/client/service.ts 与 src/client/builtins/ 的行为变更必须同步 [docs/external-plugin-guide.md](external-plugin-guide.md)。

## 4. 服务端与稳态开销

### 保存语义（fs.write）

写盘**前**按磁盘现状还原文件格式：`fileFormatOf` 一趟 64 KiB sniff 得出 {encoding, eol}，落盘走 `encodeText(restoreEol(...))`；**客户端只发送 LF**，行尾由服务端还原；新文件 UTF-8 + LF，不推断项目级约定。改这条路径 tests/editor/text-encoding.spec.ts 与 tests/files/fs-write-route.spec.ts 必须跟着红。

### git 状态轮询只有一条

src/client/ui/git-status.ts，一次抓取 4 个进程：基线 30 s、慢往返依次退档到停表；**空闲不 notify**；`poll: false` 的消费者永不持有定时器。不要自建第二个轮询器。

### 稳态开销

原生 tab 一律 `keepMounted`，挂载过的 body 永久存在（宿主没有 LRU）。因此：

- 轮询器 / socket / 观察者按**可见性门控**（隐藏即停表；重新可见立刻补刷一次，但**不停**事件驱动刷新）。
- 「每会话 / 每资源」的东西全插件**单例**（引用计数或 leader），绝不按 body 复制。
- 模块级 Map 一律有**上限与淘汰**（在用项与有在飞请求的键不淘汰）。
- 新增周期性调用 `cwdOf()` 之前先估最坏成本（冷会话读 header 也要钱）。

tests/core/steady-state.spec.tsx 与 perf lane 守护这些约束。

## 5. 测试

### 改哪个子系统跑哪些 spec

契约写在每个 spec 的**头注释**里。常用映射：

| 子系统 | 目录 |
| --- | --- |
| 线索收集（Clues） | `tests/clues/` |
| 文件树 / 文件读写 / Watch / Worktree | `tests/files/` |
| Git / Changes / Diff / Graph | `tests/git/` |
| 编辑器 / Markdown / Mermaid / HTML / 预览 | `tests/editor/` |
| 原生承载面 / 侧栏 / Tab / 浮窗 / Guide | `tests/native/` |
| 任务管理 / Subagent / Team / Timeline | `tests/tasks/` |
| 侧边对话 / 划选引用 | `tests/sidechat/` |
| 宿主基线 / Manifest / 皮肤 / i18n / 图标 / 产物契约 | `tests/contracts/` |
| 服务注册 / 路由 / 配置 / 终端 / 稳态 / 通用工具 | `tests/core/` |
| Playwright 端到端与真机挂载 | `tests/e2e/` |

### 跨平台（ubuntu + windows 双 runner）三条硬规则

1. 测试不得依赖 rg / fd / jq 这类非普适二进制——缺了是**收集阶段整文件失败**。
2. fixture 文件名两平台都要合法：`* ? : " < > |` 在 Windows 非法；要验证元字符就用 `a[b]` 这种良构的，不要用未闭合的 `a[b`。
3. 按「入参平台」推导路径的函数必须用同方言的 `node:path`（posix / win32），否则本地永远绿、runner 上永远红。

### e2e

- spec 命名 `*.e2e.ts`，与 vitest 的 exclude 双保险；**改 exclude 必须保留默认排除项**。
- Windows lane 用 `pnpm test:windows`（`--maxWorkers=1`），vitest.config.ts 的 `testTimeout: 30_000` 与它配套。
- 已知 flake：tests/files/fs-watch.spec.ts 在满载下偶发超时（#868），隔离运行稳定——不要为它改代码，也不要把它当成本批次回归。

### 隔离测试（真机 / 手工 DSH 验证必守）

任何启动真实 `dsh`（含 `dsh web`、插件安装验证、Playwright 截图或手工复现）的测试，**禁止**复用开发机默认 `~/.dsh` 或固定端口（如 `3000`），必须按以下流程隔离并清理：

1. **独立临时 `DSH_HOME` + 新建 profile 配置**：每次测试在 `/tmp` 下创建全新目录（如 `SCRATCH=$(mktemp -d /tmp/dsh-test.XXXXXX)`，设置 `export DSH_HOME="$SCRATCH/home"`），在其下初始化独立 profile（`package.json` / `cordis.patch.yml` / `pnpm-workspace.yaml`），绝不写入 `~/.dsh`。
2. **新端口启动**：一律使用 `--port 0 --no-open`（让 OS 分配空闲端口；若脚本需显式端口则先探测随机未占用端口），避免与本机正在运行的 DSH 实例冲突。
3. **测完清理**：测试结束（无论成功或失败，建议通过 `trap` 兜底）必须：
   - 杀掉本次拉起的 `dsh web` 后台进程；
   - 删除临时 `SCRATCH` 目录（`rm -rf "$SCRATCH"`）；
   - 清理仓库根目录遗留的临时 `.tgz`、临时截图目录（`.tmp-*`）与不需要的测试产物。

### 挂载冒烟（部署层唯一信号）

`pnpm test:mount`：`pnpm build && pnpm pack` → scripts/e2e-mount.sh 装进全新 scratch profile → 起真实 `dsh web`（keyless、`--port 0`）→ Playwright。它断言：插件挂载且无 pageerror / console 错误；原生 guide 里**宿主自己的终端条目恰好 1 条**；browser 条目**显式缺席**；文件树经 files 接管能打开 seed 文件并加载 editor chunk；native-reload.e2e.ts 的页面内条目替换前后都无 `native register … error`。

环境注意：`NODE_OPTIONS=--max-old-space-size=4096`；**不要加 `--legacy-peer-deps`**（会跳掉 boot 必需的 peer）；本机 registry 是 npmmirror，装不到新预发布时加 `--registry https://registry.npmjs.org`。

## 6. 常用命令

| 目的 | 命令 |
| --- | --- |
| 类型检查 | pnpm typecheck |
| Lint | pnpm lint |
| 全量单测 | pnpm test |
| 单文件 / 单用例 | pnpm exec vitest run tests/<name>.spec.ts |
| 改了哪些文件就测哪些（5s 级） | pnpm test:fast src/client/changes/git-graph-section.tsx |
| 挂载冒烟单跑一条 e2e（~16s） | pnpm test:mount:one git-graph |
| Windows 串行单测 | pnpm test:windows |
| 构建 | pnpm build |
| 打包 | pnpm pack |
| 消费方类型面 | pnpm check:consumer-types |
| 搜索引擎输出形状 | pnpm check:engines |
| 挂载冒烟 | pnpm test:mount |
| 挂载冒烟（单条用例） | pnpm test:mount:one <playwright filter> |
| 双挂载回归 | pnpm test:mount:aggregate |
| 依赖 peer 体检 | pnpm peers check |

**快速循环**：全量单测在这台机器约 4.5–6.5 分钟（324 个 spec、4200+ 例，其中真起 git 的集成 spec 占大头），日常改动**不要**每轮都跑全量：

- `pnpm test:fast <改过的文件…>` 走 `vitest related`，只跑依赖到这些文件的 spec（实测改一个组件 → 11 个文件 / 158 例 / 5.3s）。不带参数时是空跑（退出码 0）。
- `pnpm test:mount:one <filter>` 只跑匹配的 e2e（实测 `git-graph` 一条 → 16s；整条 lane 3.5 分钟）。
- 收尾再跑 `pnpm test` + `pnpm test:mount` 作为门禁证据。
- **不要在全量跑的同一工作树里切分支或改文件**：vitest 读的是实时文件，中途切换会得到「混合工作树」的假失败（本项目已踩过：rebase 期间跑全量，`tests/search-select.spec.tsx` 直接报文件不存在）。
- `vitest --changed HEAD` 在本仓**不会**收窄范围（实测仍跑满 323 个文件），别拿它当快跑。

## 7. 分支、门禁与宿主边界

### 分支模型（`dev` 集成 / `main` 只收发版）

- 功能与修复先进 `dev`：`feat|fix|chore|docs|test/*` 从 `dev` 切出、合回 `dev`；回填贡献者 PR 沿用对方分支名。
- **不要用 `dev/` 前缀命名分支**：本地已有 `refs/heads/dev`，`dev/x` 会撞 ref（`cannot lock ref`）。
- `main` 只在发版时从 `dev` 合入，流程见 [release.md](release.md)。
- **纯文档改动**（README / AGENTS.md / docs/ / CHANGELOG）允许不切分支，直接提交 `dev`（`main` 受保护，仍须走 PR）。
- CI 的 `push` 覆盖 `main` 与 `dev`；`pull_request` 不看 base，合进 `dev` 的每一批都有门禁。
- 并行开发用 `.worktrees/`（每槽独立 `node_modules`）；**集成只在单一 worktree 串行做**。
- **`main` 受保护：禁止强推、禁止删除，所有改动必须走 PR**（审批数 0、`enforce_admins` 打开——作者可自行合并，不需要 approve，也不要求 CI 绿）；发版合 `main` 同样走 PR，不能直接 `git push origin main`；见 [release.md](release.md)。
- 外部贡献者走 `gh pr create` + review；维护者整合贡献者 PR 时优先把对方分支 rebase 到最新 `dev` 后 `git merge --ff-only`（保留作者并让贡献提交进入 first-parent），只有无法 rebase / 必须保留合并关系时才用 `--no-ff`，并在 merge message 与发布 note 中写明贡献者；每批都要跑门禁。

### 门禁：改什么跑什么

| 改动 | 必跑 |
| --- | --- |
| 任何非文档改动 | typecheck + lint + test |
| 动构建产物 / 公开导出面 | 上面 + build + check:consumer-types |
| 动承载面（客户端渲染、tab、原生侧栏、编辑器、文件 / Git / 终端路由、事件通道） | 上面 + **test:mount**（真实宿主 + Chromium） |
| 动 win32 分支 / 安装脚本 | 上面 + test:windows |
| 改搜索引擎 | check:engines |
| 抬 DSH 基线 | [dsh-version-adaptation.md](dsh-version-adaptation.md) 的清单 |

挂载冒烟的机制、断言与环境注意见 §5「挂载冒烟」，命令见 §6。已知 flake：tests/files/fs-watch.spec.ts 在满载下偶发超时（#868），隔离跑通过即可，不要为它改代码。

### 宿主边界与发布约束

- **禁止修改 DSH 源码**（官方 checkout `~/.dsh/source/current` 零写入）。缺能力时用宿主现成的只读 / 公开 API 或插件自有路由；做不到先说明取舍。
- **挂载只走 `cordis.patch.yml` + profile 机制**：插件作为独立包被 profile 引用，不反向侵入 DSH。
- **市场受管安装约束**：`dependencies` / `peerDependencies` / `optionalDependencies` 不得出现 `cordis`；`scripts` 不得含 `preinstall` / `install` / `postinstall` / `prepare`（tests/contracts/market-manifest.spec.ts 守护）。
- **不写运行时兼容层**：抬基线就抬下限，旧宿主固定旧插件版本（见 [dsh-version-adaptation.md](dsh-version-adaptation.md)）。
