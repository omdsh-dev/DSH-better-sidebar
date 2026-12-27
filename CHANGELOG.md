# Changelog

> 本文档收录 dsh-better-sidebar 的完整发布历史（最新版摘要见 [README](README_ZH.md)；同步发布于 [GitHub Releases](https://github.com/omdsh-dev/DSH-better-sidebar/releases)）。

### v0.37.0

- 📱 **装机版里单文件下载改走系统分享面板**：iPhone「添加到主屏」的装机版没有下载管理器——点下载（文件行菜单或查看器里的「下载」）后，系统会跳到一个关不掉的系统文件页、把 dsh 页面吃掉，或者点了完全没反应。现在装机版把字节直接交给系统分享面板，在面板里选「存储到 "文件"」（或 AirDrop / 其它 App），页面原地不动；这台设备交不出文件分享能力时静默照旧的 anchor 下载，中途关掉分享面板也不产生任何额外动作。浏览器网页版与桌面版行为一字未改。

- **后台任务 / 子代理不再把已展开的侧边栏切走**：此前“有新后台任务时自动激活任务管理页”在侧边栏正显示其他页面时仍会跳到任务管理页——插件误以为宿主的 `revealIfOpened: false` 会让 `openTab` 不聚焦，但 DSH 的页面打开本身总会展开并激活页面。现在后台打开后会把读者原先的活动页签立刻恢复，只留下任务页与未读红点；同时未读红点改为依据宿主真正的活动页签判定，不会再被展开态所有标题共有的 `visible: true` 立刻抹掉。

- ⚡ **适配 DSH 0.4（0.4.0-rc.1）**：`engines.dsh` 与 14 条 DSH peer 抬到 `0.4.0-rc.1` 基线（`>=0.4.0-rc.1 <0.5.0` / `^0.4.0-rc.1`），Cordis `4.3.0`、schemastery `>=3.21.0 <4`，Node 基线对齐到 `^24.22.3 || >=26.13.1`（CI、release、安装脚本与文档同步）；关联服务键名迁移为 0.4 的 `:` 形态（`connection:authentication`、`remote:desktopFiles`、`remote:sidechat`、`remote:pluginManager`），线索工作区目录改读 `workspaceRegistry.environments.mainDirectory(workspace.defaultEnvironmentId)`（`Workspace.path` 已在 0.4 移除），LLM 类型扩展入口同步迁到 `@deepseek-ai/dsh-llm/types`。
  - 🩹 修复 DSH 0.4 下从文件面板打开 PDF、xlsx、docx 等宿主自有格式时提示「读取失败：path must be an absolute path」：文件地址按 0.4 契约在会话范围内保留绝对路径（可选 `?host=` 指定执行宿主），旧的相对地址仍可解析并按会话 cwd 还原。

- 📐 **图片像素查看器 Phase 3：矩形测量工具与窄侧栏线性缩放**：开启「图片像素测距工具」后，底部工具栏新增矩形测量——按像素边缘吸附拉框，标出宽度、高度与左上 / 右下像素坐标，可拖四个角调整大小、在框内拖动整体移动，或在删除工具下点选单条删除，也支持画布边缘自动滚动与一键清空；选择工具悬停测量线或矩形时边框加粗。侧栏宽度从 460px 到 320px 时，底部工具栏的间距、字号与图标连续线性缩放，最窄宽度下 7 个工具按钮与像素信息仍完整显示。同步补齐中英文 README 的图片查看器说明与 8 国语言词典。 ([#1492](https://github.com/omdsh-dev/DSH-better-sidebar/pull/1492))

- 文件预览插件目录新增 **dsh-3d-viewer**：支持 GLB / GLTF / OBJ / STL / PLY / FBX / DAE / 3MF / VOX / PCD / XYZ / 3DS 的 3D 模型预览，含轨道缩放、动画播放、线框与网格切换，以及模型同目录的外部资源。

- 移除输入框上方任务进度条的整行悬停底色，保留按下反馈。

- 点击不支持预览的文件时，在侧边栏内容区左下角按文件类型推荐对应的预览插件，并提供通过宿主插件管理器一键安装启用的按钮（安装后刷新页面生效），提示可在右上角关闭；没有内置插件管理器的宿主降级为复制安装命令。预览插件目录补充各插件的支持扩展名与安装源。

### v0.36.0

- ⚡ **任务管理页轮询不再重复折叠未变化的会话**：`subagents.live` 与 `workflows.list` 此前每 3 秒 / 5 秒对所有会话重新整理活动摘要与工作流运行；现在按会话缓存折叠结果，仅在日志窗口、运行标记或工作流实时镜像变化时重算，响应内容保持不变。

- 文件树监听断线重连后会批量刷新当前展开的目录，补回断线期间遗漏的变化。 ([#1025](https://github.com/omdsh-dev/DSH-better-sidebar/issues/1025))

- 🐞 **Markdown 代码块里形如 `[label]: destination` 的行不再被当成引用定义抽到文末**：预览此前对每个 markdown 段落逐行匹配引用定义，于是代码块里演示 PowerShell `[Type]::Method()`、正则或 YAML 片段的普通行会被误认成真正的定义——那一行从代码块里消失，又在文末重复出现一次。现在先过与图片 / 链接改写共用的代码区掩码，再对掩码后的文本逐行扫描并还原命中行，代码区不再能定义任何东西。
  - 🧪 测试：`tests/markdown-html.spec.ts`（围栏代码块；波浪号围栏与未闭合围栏）。

- 🖱 **文件树右键的「用默认应用打开 / 在文件管理器中显示」不再必然失败**：这两条路（以及「打开方式」子菜单里的本机应用列表）此前把行的**会话相对路径**原样交给宿主的桌面打开，宿主用 `resolve()` 解析并拿它和文件系统后端的 realpath 严格比对——相对路径被拼到宿主进程的 cwd，路径里只要有一段是 junction / 符号链接也永远对不上校验，条带里只剩一句 `无法打开：<path>`。现在三处调用点都先按会话 cwd 绝对化（复用既有的 `resolveSidebarPath`），再经新增的只读 API `fs.realpath` 取规范拼写；取不到时回落原路径，等同于修复前行为。已绝对路径（盘符 / UNC / POSIX 根）与未知 cwd 不受影响，错误条带仍显示读者右键的那条路径；「打开方式」子菜单中的应用行使用宿主 `applications` 返回的应用图标，宿主没有图标或图片加载失败时改用官方 `OpenTargetButton` 同款的 native-open 图标，不再显示 # 代码占位符。

- **任务管理显示各 Agent 的模型**。主代理和子代理的图卡显示模型与已记录的推理档位，未记录档位时仍显示模型；树状图和节点详情显示带服务商的完整路由，方便对照各 Agent 的实际路由。（[#1178](https://github.com/omdsh-dev/DSH-better-sidebar/issues/1178)）

- ⚡ **空白会话的会话相位轮询不再每秒唤醒主线程**：`session.phase` 轮询改为退避（首次 1 秒，相位未变时逐步延长到最多 5 秒）；标签页隐藏时不挂任何定时器，重新可见或窗口重新聚焦时立即刷新并把节奏重置回快节奏。

- **`sidebar_open` 明确区分请求已派发和已排队**（[#1174](https://github.com/omdsh-dev/DSH-better-sidebar/issues/1174)）。开启模型主动打开侧栏后，工具反馈会说明请求是交给了已连接的侧栏，还是在等待连接。派发成功时，工具会提示页签是否已显示仍未确认。

- 🖼️ **从会话中打开的 Markdown 裸文件名也能正确显示相对图片**：当打开地址只有 `README.md` 等文件名、没有目录部分时，以会话工作区为基准解析图片，不再误当成文件系统根目录；相对地址中的前导 `..` 也保留给宿主按工作区路径解析。适用于 Markdown 图片语法及内嵌 HTML 图片。
  - 🧪 测试：`tests/markdown-images.spec.ts`、`tests/markdown-html-render.spec.tsx`。

- ⚡ **侧栏开合动画期间不再反复触发布局测量**：关闭底部面板时跳过中心列 `getBoundingClientRect()` 读取，打开时单独测量而不再重建 `ResizeObserver` / `MutationObserver`；宿主标记 `[data-animating]` 期间，右侧栏展开态的轮询直接复用缓存，中心列尺寸测量延迟到动画稳定后再结算。

- 🩹 **修复容器工作区（会话 cwd 是仓库父目录）下 Git 历史报错、未跟踪文件 diff 预览为空**（[#1286](https://github.com/omdsh-dev/DSH-better-sidebar/pull/1286)）：历史读取与提交图共用子仓库发现，不再报 `not a git repository`；未跟踪文件的预览路径改为按状态读解析出的仓库根计算。

- **标签页与原生页签的悬浮提示显示文件绝对路径**。同时打开多个同名文件时，悬停即可分辨目录；标签本身仍只显示文件名，提示只在悬停时出现。[#1290](https://github.com/omdsh-dev/DSH-better-sidebar/issues/1290)

- 🩹 **修复侧边栏挂载后立即卸载时偶发 `agent-opens` WebSocket 握手被提前关闭的控制台报错**：首次连接改为延迟到下一轮事件循环发起，同一轮内清理会取消尚未开始的连接。已经开始的握手仍可能在卸载时被关闭。 ([#1294](https://github.com/omdsh-dev/DSH-better-sidebar/pull/1294))

- 🩹 **配对远端下文件下载与预览不再整页跳到 `forbidden`**（[#1302](https://github.com/omdsh-dev/DSH-better-sidebar/pull/1302)）：手机经远程 Web UI 配对后，文件树「下载」、查看器里的下载链接、压缩下载与 HTML 预览都会整页变成一行 `forbidden`（HTTP 403）。这些入口是顶层导航，带不上设备凭据；现在内置的下载/预览 URL 经新增的 `hostNavigationUrl()` 解析，远程通道安装期间自动补 `/remote` 且不叠加，fetch 路由与 WebSocket 保持裸路径，通道退役后回到裸路径。
  - 🧪 测试：`tests/core/base-path.spec.ts` 新增五例，覆盖四类 HTTP 路由的通道前缀形状、fetch 路由保持裸路径、前缀不叠加、WebSocket 不被改写与通道退役后的回退。

- 第三方插件未提供图标时，起始页卡片、「更多」菜单和设置中的卡片列表会显示宿主样式的立方体图标。[#1268](https://github.com/omdsh-dev/DSH-better-sidebar/issues/1268)

- **Markdown 公式引用保留 LaTeX**（[#1253](https://github.com/omdsh-dev/DSH-better-sidebar/issues/1253)）：从 Markdown 预览选中行内或独立公式并添加到对话时，引用保留公式源码、数学标记和同一选区内的正文。
  - 🧪 测试：`tests/editor/text-editor-selection-target-ui19.spec.tsx` 覆盖行内公式与正文混选、只选中公式一部分，以及按渲染字形或容器选中独立公式。

- 🕘 **提交图每行末尾显示作者与相对时间**（[#1345](https://github.com/omdsh-dev/DSH-better-sidebar/pull/1345)）：行尾固定一列「作者 · 相对时间」，与悬停卡同一口径，精确时间戳、短哈希与完整提交信息仍留在悬停卡和详情卡，行高 28px、省略号与窗口化分页不变。
  - 🧪 测试：`tests/git/git-graph-ui.spec.tsx` 断言单行四格布局与行尾文本。

- **任务管理**：工作流图支持普通滚轮或双指滑动平移、Ctrl + 滚轮或捏合以指针为中心缩放，+ 和 − 每次调整 10 个百分点，仍可拖动空白处平移并用适配按钮复位。任务图与树沿用低调统一的官方配色，不再按角色套用多种颜色；树行之间增加了间距，卡片不再紧贴，画布布局与适配比例保持原样。 ([#1348](https://github.com/omdsh-dev/DSH-better-sidebar/pull/1348))

- ⚡ **会话已有任务记录时，侧栏不再反复重开任务订阅**：`useHostFeeds` 每次渲染都会重新读取 `clientJobs(ctx)` 并拿到新的服务代理，导致 `job/list` 订阅被反复释放和重建；现在按 `ctx` 缓存服务实例，消除了空闲时的持续重订阅开销。

- 🧑 **提交图按提交人筛选**（[#1356](https://github.com/omdsh-dev/DSH-better-sidebar/pull/1356)）：提交图头部在分支选择器旁新增提交人选择器，候选来自当前分支范围内出现过的全部提交人（`姓名 <邮箱>`，按 mailmap 归一并按提交数排序，可按姓名或邮箱片段筛选），选中后只显示该提交人的提交；分支与提交人两个筛选同时生效、各自重置分页，并在切换仓库或工作树时重置提交人筛选。身份匹配是整条精确比对，身份里的正则元字符按字面处理。
  - 🧪 测试：`tests/git/git-graph.spec.ts` 覆盖作者清单生成、按分支收敛、mailmap 归一、带筛选的分页游标与非法身份拒绝；`tests/git/graph-author-picker.spec.tsx` 与 `tests/git/git-view-worktree.spec.tsx` 覆盖筛选面板、提交人请求与作用域重置。

- 🪟 **macOS 桌面版新增「一键关闭窗口」按钮**：会话头右排（底部工作台开关旁）新增关窗入口，点击后通过宿主关窗通道把窗口收到后台；仅在 macOS 桌面版（`<html data-platform="darwin">`）渲染，Windows / Linux 桌面与 Web 不显示。（[#1360](https://github.com/omdsh-dev/DSH-better-sidebar/pull/1360)）

- **文件树支持折叠到父文件夹**（[#1363](https://github.com/omdsh-dev/DSH-better-sidebar/issues/1363)）：右键嵌套目录可收起上一层可见目录，兼容紧凑目录链，其他分支及子目录的展开记录保留。

- 🔢 **文件列表与「变更」视图的按名称排序改为数字感知**（[#1366](https://github.com/omdsh-dev/DSH-better-sidebar/pull/1366)）：此前按纯字典序比较，`file-10.txt` 排在 `file-2.txt` 前面、`v10.tex` 排在 `v2.tex` 前面；现在名字按数字段与非数字段逐段比较，数字段按数值排序（`BigInt` 保留 20 位以上序号），数值相同再按前导零个数排（`v1` 在 `v01` 前）。非数字段与「变更」视图的固定排序规则保持原有大小写与语言顺序，文件夹优先、「按类型」与「按修改时间」语义不变。
  - 🧪 测试：`tests/files/file-tree-sort.spec.tsx` 与 `tests/git/changes-ops.spec.ts` 覆盖文件树与变更列表的自然序、前导零、超长数字、大小写回落及全序性质。

- 🖼 **内置图片像素查看器（Phase 1）**：常见光栅图片（png / jpg / jpeg / gif / webp / bmp / ico）改由插件内置预览接管，SVG 仍交给宿主；画布保持与宿主预览一致的简洁外观，缩放 / 100% / 适应窗口控件收进底部左右两侧的悬浮胶囊（参考官方引用文本样式），不额外显示底部信息条；支持滚轮按光标连续缩放、适应窗口、100% 实际像素、最近邻渲染、600% 起显示像素网格与对齐透明棋盘格、拖拽平移、右键宿主图片菜单。在设置中关闭图片查看器后，文件会回退到宿主默认预览。 ([#1368](https://github.com/omdsh-dev/DSH-better-sidebar/issues/1368))
  - 🧪 测试：`tests/editor/image-view.spec.ts`、`tests/editor/image-preview.spec.tsx`、`tests/core/builtins.spec.ts`、`tests/native/native-surface.spec.ts`。

- **任务结束后可自动收起侧栏**（[#737](https://github.com/omdsh-dev/DSH-better-sidebar/issues/737)）：在「设置 → 侧边卡片 → 常规」开启后，仅收回自动展开的侧栏，当前会话子代理和后台任务全部结束并空闲 3 秒后生效，标签页保留。其他会话的推送不延后收起；任务页被移成浮窗或替换后保留当前布局。同时稳定宿主任务订阅，避免 Cordis 返回的新代理在每次推送后重置监听、漏掉新任务。

- 🏷️ **任务管理开放 Agent 卡片徽标接口**：外部插件可用 `ctx.betterSidebar.registerAgentCardBadge` 在工作流图和树添加徽标；只传实际会话 ID，插件卸载时回收，不再需要替换侧栏构建产物。

- 其他插件已注册同名 tab kind 时跳过重复镜像，不再在诊断条显示误报的 “already registered”。 ([#1405](https://github.com/omdsh-dev/DSH-better-sidebar/issues/1405))

- 修复 Windows 使用 MSYS Git 时侧栏无法加载文件差异、识别链接工作树或读取合并与变基状态的问题。

- 停用或热更新侧栏时清理该实例挂载的样式，避免旧样式留在页面中。

- 🌐 **Git 提交信息生成支持独立语言选择**（[#1183](https://github.com/omdsh-dev/DSH-better-sidebar/issues/1183)）：此前生成提交信息时只能跟随系统语言，现在可以在 Git 卡片设置中单独选择生成语言（跟随系统 / 中文 / 英文）。设置值存储在 `pluginSettings.git.commitLanguage`，默认 `auto` 保持原有行为（跟随系统语言），选择 `zh` 或 `en` 则强制使用对应语言生成提交信息。

- 📚 **插件目录的 dsh-zotero-workspace 更新到 v0.1.1**：补齐 DSH 0.3 所需的 `dsh.client.inject` 声明与 `engines.dsh` 范围，并改为显式路由鉴权声明。

- 🩹 **后台任务行不再被两端裁切**（[#1410](https://github.com/omdsh-dev/DSH-better-sidebar/issues/1410)）：任务行是 `ActionButton`，内容始终包在它渲染的 `.buttonLabel` 里；这个 span 是按钮的 flex 项，`min-width: auto` 让它拒绝收缩到内容下限以下。而一条后台任务的 label 就是一整行命令，实测 min-content 宽 1177px，于是 wrapper 撑到按钮之外、又被按钮的 `justify-content: center` 居中，抽屉里只剩命令中段：状态点与类型标签落到左边界外，状态标签与耗时落到右边界外，`.jobsLabel` 的 `text-overflow: ellipsis` 也永远不触发。现在按钮改为 `justify-content: flex-start`，wrapper 加 `flex: 1 1 auto; min-width: 0` 并把内容改为左对齐，长命令在开头之后单行省略；耗时不再被超长命令挤没，抽屉标题也改为左对齐、折叠箭头回到行尾。
  - 🧪 测试：`tests/contracts/jobs-row-overflow.spec.ts` 钉住按钮的收缩与左对齐、wrapper 的 `min-width: 0` 与填充、以及 `.jobsLabel` 的省略号，避免后续「顺手改回去」重新溢出。

- 大小不超过 5 MiB 的 HTML 文件即便含有超长行，也能打开渲染预览。切换到「原文」后可分页阅读或下载文件，仍会禁用编辑以免界面卡住。 ([#1415](https://github.com/omdsh-dev/DSH-better-sidebar/issues/1415))

- 🩹 **设置「侧边卡片」页恢复滚轮滚动**（[#1411](https://github.com/omdsh-dev/DSH-better-sidebar/issues/1411)）：宿主设置弹窗的 `.options` 是块级滚动容器，设置节在其中高度自适应、`.groupPane` 自身永不溢出；其上原有的 `overscroll-behavior: contain` 使滚轮在这个不溢出的滚动容器上被吞掉、阻断向 `.options` 的滚动链，整页滚轮无响应。移除该声明后滚轮正常链回宿主滚动容器；插件自带侧栏设置座（限高父级）仍内部滚动，仅边界处滚轮按默认行为外链。
  - 🧪 测试：`tests/e2e/settings-scroll-chain.e2e.ts` 在真实宿主挂载冒烟断言「pane 不溢出且外层溢出时，滚轮必须滚动外层滚动容器」——去掉修复即红。

- 🩹 **任务树更易扫读**。每个任务上下各增加 3px 留白，标题与状态之间增加 2px 间距。折叠按钮和连接线随之对齐，拓扑图布局保持不变。 ([#1404](https://github.com/omdsh-dev/DSH-better-sidebar/issues/1404))

- 🖱️ **划选浮层改为官方引用 pill，并修复编辑器选区 Backspace/Delete 失效**（[#1419](https://github.com/omdsh-dev/DSH-better-sidebar/issues/1419)）：CodeMirror 选中文字后不再把焦点自动抢到菜单按钮上——原来的首项自动聚焦使用户按 Backspace/Delete 时按键落在菜单按钮上，选区既不删除、控件也不消失；现在焦点留在编辑器，删除键正常删除选区并隐藏控件。选区控件改为官方引用文本 pill 风格的「引用 | 侧栏引用 | 翻译 | 编辑」，不再有二级改写悬浮菜单。
  - 点击「编辑」显示官方组件输入框（占位「描述编辑内容...」+ 确认按钮）与快捷 Chip「扩写 / 去 AI 味 / 缩写 / 续写」；输入框为空且未选 Chip 时确认禁用。CodeMirror 面确认后走 `selection.rewrite` 直接改写路由，结果切换为可滚动 diff 弹层，右下角使用小号官方「拒绝 / 接受」按钮，接受只写回当前编辑器缓冲区（保留撤销与显式保存）；预览与线索表面仍走原有侧边会话编辑链路。
  - 翻译结果弹层按钮同步改为右对齐小号官方「返回 / 复制」按钮，不再占满宽高；翻译与编辑的加载反馈改为操作按钮内联 spinner，移除原来的居中加载蒙版。`selection.rewrite` 与翻译共用宿主 LLM service / 会话模型路由，不建立 Agent、草稿或写盘；选区按数据处理，失败、截断、空结果与取消均按原契约报错。
  - 🧪 测试：`tests/sidechat/selection-rewrite.spec.ts` 覆盖新路由校验与流式失败/取消/超时；`tests/sidechat/selection-action-menu.spec.tsx` 覆盖 pill 顺序、中英文案、编辑禁用/加载/diff 接受拒绝与翻译小号按钮；`tests/editor/text-editor-selection-target-ui19.spec.tsx` 与 `tests/e2e/selection-editor-ui.e2e.ts` 在 jsdom 与真实宿主上验证 Backspace/Delete 删除选区并隐藏控件、焦点不再被菜单抢走以及完整编辑/翻译流程。

- 🧩 **React peer 范围补齐宿主实际提供的 React 19.3.1**：DSH 0.3.0-rc.3 的 `@deepseek-ai/dsh-client-ui-react` 通过浏览器模块表提供 React 19.3.1，而本插件的 `react` / `react-dom` peer 仍限定 `^18.2.0`，与同装的 `dsh-keyboard-shortcut@0.3.0`（`^19.3.1`）在 `pnpm peers check` 中产生 conflicting peer 告警。现将两个 peer 范围放宽为 `^18.2.0 || ^19.0.0`，运行代码不变。

- 🖼 **会话媒体（1/3）：会话媒体目录接口**：新增 `media.list`，把会话日志里的图片、视频、音频与文档折叠成一个目录（覆盖 `user/message` / `tool/result` / `agent/inbox/spliced` / `deliverables/presented` 四类事件，附件按内容地址去重、交付文件按路径识别，最早 `seq` 定案）。折叠结果按会话缓存 5 s，实时会话以自身 `seq` 失效；缓存由每次插件挂载持有、卸载清空。
  - 🧪 测试：`tests/media/session-media.spec.ts`（四类事件、去重、最早 `seq`、字段补全、畸形输入）、`tests/media/media-cache.spec.ts`（TTL、容量、清理）、`tests/media/media-list.spec.ts`（活跃/持久化日志、空目录、`seq` 失效与请求校验）。

- 🎨 **底部面板 Tab 的样式与动效对齐官方侧边栏 Tab**（[#1432](https://github.com/omdsh-dev/DSH-better-sidebar/issues/1432)）：底部工作台标签栏改用与官方侧边栏 Tab 相同的胶囊配方——28px 高的圆角芯片（选中态使用 tag 填充、悬停使用交互底色）、标题尾部渐隐遮罩、仅在选中/悬停/聚焦时显示的 20px 关闭按钮、标签间在选中项两侧隐去的细分隔线、28px 无底色「+」按钮，以及 38px 高的无边框透明标签栏；切换选中项时活动标签平滑滚入可视区，拖拽中的标签半透明。同时消除了此前浏览器默认按钮边框与底色造成的方形 Tab 和常驻关闭按钮。
  - 🧪 测试：`tests/native/tab-bar-style.spec.ts` 锁定官方 dockkit 的 Tab 尺寸、配色、圆角、遮罩、关闭按钮显隐与分隔线规则。

- **Git 更改列表支持按文件夹放弃与「全部放弃」**（[#1443](https://github.com/omdsh-dev/DSH-better-sidebar/issues/1443)）：未暂存分组中的文件夹行新增「放弃更改」，只丢弃该文件夹下已跟踪文件的工作区改动；分组标题右侧新增「全部放弃」，一次放弃该分组内所有可放弃的改动。两者都保留已暂存内容与未跟踪文件，并在执行前确认。

- 🩹 **切换会话后，底部工作台不再因上一会话的右栏全屏而空白**（[#1323](https://github.com/omdsh-dev/DSH-better-sidebar/issues/1323)）：宿主会保留非当前会话的右侧栏 DOM，全屏标记此前会匹配到任意残留的全屏面板，导致 A 会话全屏后 B 会话的底部工作台打不开。现在只跟随当前会话的右栏面板，切换会话时重新同步。
  - 🧪 测试：`tests/native/right-panel-fullscreen.spec.ts`。

- 🪟 **Windows E2E 正常结束、失败或中断后不再遗留 `dsh web` 孤儿进程**（[#1462](https://github.com/omdsh-dev/DSH-better-sidebar/issues/1462)）：此前清理只结束 npx 包装层，cmd 下的真实 node 服务会继续累积并拖慢同机 DSH；现在 Windows 按进程树结束本次启动的服务，Unix 在独立进程组中清理整组，三条 E2E lane 共用同一套启动、清理与中断 trap。

- 🩹 **配对远端禁 cookie 模式下 PDF 预览与 `mediaUrl` viewer 恢复可用**（[#1467](https://github.com/omdsh-dev/DSH-better-sidebar/pull/1467)）：`mediaUrl()` 恢复为裸 `/sidebar/file` 路径，让远程通道的 fetch 补丁继续改写并附带 `x-dsh-remote-device` 凭据（PDF 预览与 `fetchStrategy='mediaUrl'` 的第三方 viewer 都走 fetch）；`<audio>`/`<video>` 的媒体源改走新增的 `mediaSrcUrl()` 自动补 `/remote`，不依赖通道未覆盖的 `HTMLMediaElement.src` 补丁。
  - 🧪 测试：`tests/core/base-path.spec.ts` 锁定有/无通道 seat 时 `mediaUrl()` 与 `mediaSrcUrl()` 的 URL 形态；新增 `tests/editor/media-preview.spec.tsx` 覆盖 `<video src>` 的 `/remote` 前缀。

- 📐 **图片像素查看器 Phase 2：像素测距与底部交互优化**：设置 → 侧边卡片 → 图片 新增「图片像素测距工具」开关（默认关闭）。开启后右下角出现测距工具栏，支持拖动 / 单轴 / 双轴测距、像素边缘吸附、端点微调和删除 / 清空；左下角显示图片尺寸与鼠标当前像素坐标。底部缩放胶囊居中，点击百分比弹出官方菜单（适应窗口与 25%–3200%），窄侧栏自动抬行不重叠；像素网格阈值改为 >800%。
  - 🧪 测试：`tests/editor/image-preview.spec.tsx`、`tests/editor/image-view.spec.ts`、`tests/core/prefs.spec.ts`、`tests/core/steady-state.spec.tsx`。

- 📱 **触屏长按文件行弹出行菜单**（[#1471](https://github.com/omdsh-dev/DSH-better-sidebar/pull/1471)）：iOS Safari 从不为"按住"派发 `contextmenu`，手机也没有右键，行菜单（复制路径 / 引用 / 下载 / 新建…）在 iPhone 上一直打不开。现在按住任意文件行、目录行或工作区根行 480 毫秒，打开的就是右键那份行菜单（菜单就锚定在被按的行上）；手指移动超过约 10 像素按滚动处理并取消按压，菜单弹出后 iOS 补发的那一次点击会被吃掉一次、不会顺带打开文件。桌面右键路径一字未变，列表滚动不受影响。
  - 🧪 测试：`tests/files/file-tree-longpress-menu.spec.tsx` 覆盖长按开菜单与锚点、快速轻点不弹菜单且照常打开文件、移动超阈值取消、桌面右键不回归、根行长按拿到目录菜单、卸载后按压计时器不留悬挂触发。

- ⚡ **修复新会话首轮线索注入读取设置时重复查询全局设置描述、拉长 Host 心跳的问题**（[#1476](https://github.com/omdsh-dev/DSH-better-sidebar/pull/1476)）：单次偏好读取（以及编辑保存后的回读）现在只向宿主查询一次设置描述，不再重复触发两次 `settings.describe()`，同时保留编辑时的 revision 校验与「条目暂时缺失不当作显式关闭」的既有语义。
  - 🧪 测试：`tests/core/settings-face.spec.ts` 覆盖一次 `readPrefs()` / `get()` / `update()` 只触发一次全局描述、编辑仍校验 revision，以及重挂载期间条目缺失或读取报错不注销已开放工具。

- 🩹 **Markdown 预览恢复滚动**（[#1478](https://github.com/omdsh-dev/DSH-better-sidebar/issues/1478)）：`.editorMd` 预览容器缺少 `height: 0`，导致 flex 子元素的高度计算基于内容而非父容器约束，`overflow-y: auto` 无法触发滚动——容器随内容扩展，scrollHeight 始终等于 clientHeight。添加 `height: 0` 后 flex 从 0 开始计算并扩展到父容器剩余空间，滚动条正常出现。

- 编辑器现支持 Fortran `.f90` 和 `.f95` 文件的语法高亮，兼容大写扩展名。 ([#572](https://github.com/omdsh-dev/DSH-better-sidebar/issues/572))

- 编辑文件后，Git 行号着色与左侧变更色条保持对齐。 ([#934](https://github.com/omdsh-dev/DSH-better-sidebar/issues/934))

- **任务管理**：任务页的 jobs drawer 在运行中的后台任务行显示任务上报的实时进度（如 `3/10 done`），任务结束后不再显示残留进度，没有进度字段的行保持不变。 ([#937](https://github.com/omdsh-dev/DSH-better-sidebar/pull/937))

- 🩹 **Git「本轮文件」现在会按文件展示 `apply_patch` 的变更**（[#1420](https://github.com/omdsh-dev/DSH-better-sidebar/issues/1420)）：此前 DSH 0.3 的 `apply_patch` 工具不在文件操作识别名单里，一次补丁修改多个文件时列表只剩读取记录。现在会解析补丁中的新增、修改、删除与移动，新增文件归类为「写入」，其余归类为「编辑」，并按文件拆成独立行；点击任一行可预览该文件对应的 diff，删除文件使用结果元数据中的变更文本还原预览，失败的补丁也会标记在受影响的文件行上。Windows 会话目录下的操作路径也会统一为反斜杠，不再混用两种分隔符。
  - 🧪 测试：`tests/git/changes-ops.spec.ts` 覆盖多文件拆分、移动、删除元数据、失败传播与 PTC；`tests/git/changes-tab.spec.tsx` 覆盖本轮文件行、计数与逐文件预览。

- ✍️ **Markdown 编辑面新增「实时」第三态，并支持预览 / 编辑独立字号**（[#863](https://github.com/omdsh-dev/DSH-better-sidebar/issues/863) / [#1390](https://github.com/omdsh-dev/DSH-better-sidebar/issues/1390) / [#1153](https://github.com/omdsh-dev/DSH-better-sidebar/issues/1153)）：
  - 可编辑的 markdown 模式条从「预览 / 编辑」变为「预览 / 实时 / 编辑」（`.md` / `.markdown` / `.mdx`），默认仍落在预览，其他文件不出现第三态。实时态在同一个 CodeMirror 编辑面内按预览的版式就地渲染标题、粗体 / 斜体 / 删除线 / 行内代码、引用、圆点列表、分隔线、围栏代码块（含语言栏与复制按钮）、GFM 表格、图片与链接、任务列表；页面无行号与源码字体，光标/选区所在行仍露出 Markdown 源码以便编辑；光标或选区所在行仍显示 Markdown 源码，点击表格回到该段源码，勾选任务框直接写回 `[x]` / `[ ]`，超过 5000 行的文档自动退回源码。保存仍走既有 `fs.write` / 草稿 / 冲突链路；`EditorToolbarState.mode` 扩展为 `'preview' | 'edit' | 'live'` 并新增可选 `live`，只认识两态的外部 viewer 不受影响。
  - markdown 页头路径输入与模式切换之间新增 − / px / + 字号控件，步进 1px、范围 10–32px、默认 13px；预览面与编辑面各自独立记忆（实时态沿用编辑面字号），同一窗口多个 markdown 标签共享，并持久化在 `pluginSettings.markdown`（刷新 / 重开 DSH 后保留）。代码文件与其他 viewer 不显示该控件、字号不受影响。同时去掉 CodeMirror 编辑面的默认焦点环，并让实时态标题改用正文主色。
  - 🧪 测试：`tests/editor/editor-live-preview.spec.tsx` 覆盖三态切换、实时渲染与光标行露标记、表格点击回源码、任务框写回与超长文档回落；`tests/editor/markdown-font.spec.tsx` 覆盖 ±1px 步进、10–32 边界、预览/编辑独立记忆、多标签共享、持久化与仅 markdown 显示；`tests/editor/editor-host.spec.tsx` 在真实宿主页头验证控件位置与「实时」入口。

- 🩹 **修复旧版官方侧边对话插件被误判可用并误报「先在主会话发一条消息」**（[#1431](https://github.com/omdsh-dev/DSH-better-sidebar/issues/1431)）：兼容性探测现在同时确认官方插件注册的 `sidechat` tab 类型与 `remote.sidechat.fork`；仅注册旧版 tab、缺少 Remote 的插件会被判定为版本过旧，开始页卡片不再尝试必败的分叉，而是进入带「打开插件管理」按钮的升级引导页，官方自带的 guide 卡片也保留作回退。分叉失败提示按原因区分：`session/fork-unavailable` 才显示无轮次提示，接口不可用显示版本过旧，其他错误显示通用创建失败。
  - 🧪 测试：`tests/sidechat/sidechat-official.spec.ts` 覆盖旧版 tab-only 插件、缺少 `fork` 的 namespace 与错误分类；`tests/sidechat/guide-sidechat.spec.tsx` 与 `tests/sidechat/sidechat-home.spec.tsx` 覆盖开始页分流、升级引导、插件管理动作与三类失败提示；另在真实 DSH 0.3.0-rc.4 + 旧版官方插件 0.2.3-alpha.3 下验证升级引导，并以新版官方插件跑通 `official-engine` 端到端流程。

- 📚 **「储存库」展开层**：在「更改」与「提交图」之间新增可折叠的储存库树，按父子层级列出工作区仓库与子模块；每行显示仓库图标、名称、HEAD（分支 / 标签 / 8 位提交哈希）与同步或发布按钮，当前仓库使用选中图标与高亮。不提供每个储存库的 `...` 菜单；点击 HEAD 弹出宿主 Menu 列出该仓库的分支，选择后直接在该子仓库切换分支，不改动当前选中的仓库。同步/发布只作用于对应仓库；单仓库工作区同样显示该展开层，旧的分支仓库切换行与「更多操作 → 仓库」子菜单移除。
  - 🧪 测试：`tests/git/git.spec.ts` 覆盖仓库摘要（标签、游离提交、未出生分支、上游与嵌套子模块父子关系）、`tests/git/git-remote-actions.spec.ts` 覆盖发布与列表路由；`tests/git/git-repositories.spec.tsx`、`tests/git/repo-tree.spec.ts` 与 `tests/git/git-view-worktree.spec.tsx` 覆盖树层级、选择、分支 Menu、仓库级操作与回退；`tests/e2e/git-repositories.e2e.ts` 在真实宿主挂载后覆盖同一交互。

- 🩹 **侧边对话一键安装会装入与运行中 DSH 版本匹配的官方插件**（[#1423](https://github.com/omdsh-dev/DSH-better-sidebar/issues/1423)）：此前候选表硬编码旧基线并最终退回裸包名，在 DSH 0.3.0-rc.2 上会装入 registry `latest` 指向的 0.2.3-alpha.3 空壳（缺少 `remote.sidechat`，点击后只报控制台错误）。现在从客户端启动清单读取运行中宿主版本，按宿主精确版本请求官方 sidechat 并让宿主校验 `expected` 版本，仅在精确版本失败时回退到 `next` 标签；所有候选都不匹配时显式报错，不再安装旧版；已安装版本与宿主不符时也不会误报就绪或启用。
  - 🧪 测试：`tests/sidechat/sidechat-install.spec.ts` 覆盖宿主版本来自注入模块系统 / 启动清单、宿主固定 `installTarget`、`next` 回退、显式失败及拒绝启用不匹配版本。

- 🩹 **官方侧边对话插件版本与当前 DSH 不匹配时，侧边对话页直接提示「请重装」**：此前只在点「安装并启用」时返回 `incompatible-installed-version` 失败码，或对旧版 tab-only 插件只给「打开插件管理」；现在按 `listBundles` 的已装版本与宿主 release version 比对，不匹配时就显示版本号和「重装」按钮。点击后先 `removeBundle` 再按宿主精确版本 `installBundle`（带 `expected` 钉版）并提示刷新页面。
  - 🧪 测试：`tests/sidechat/sidechat-install.spec.ts` 覆盖版本比对与 `removeBundle → installBundle` 的重装路径、卸载失败即停止；`tests/sidechat/sidechat-home.spec.tsx` 覆盖版本不匹配态、「请重装」按钮与重装完成提示。

### v0.35.1

- 📣 **全渠道介绍口径与插件元数据同步更新**：统一 npm（`package.json`）、GitHub About、中英文 README 以及 DSH 客户端插件市场详情页（`locale/*.json` 与 `detail/DETAIL*.md`）的描述，聚焦 **better**-sidebar「开箱即用的全能开发工作台、高度可自定义、任意标签页随时退回官方版」定位，并补齐 v0.35 全套功能说明与客户端界面安装指引。

### v0.35.0

- 🩹 **划选操作浮窗不再遮挡多行拖拽选区**：此前在 CodeMirror 编辑器中拖拽选区时会边拖边弹出操作菜单，且菜单仅锚定在 `sel.head` 单点或选区顶部 `top` 边缘；当选区靠近视口上方触发下方展开（`menuBelow`）或向下多行拖拽时，浮窗会直接压在被选中的文本行上。现在拖拽期间保持浮窗隐藏，松手后再按选区完整纵向区间 `[top, bottom]`（并对编辑器滚动区可见范围裁剪）定位——上方空间足够时贴选区上缘上方展开，否则贴选区下缘下方展开，Markdown 预览与线索文档正文一并同步，不再遮挡已选文字。
  - 🧪 测试：`tests/sidechat/selection-action-menu.spec.tsx` 覆盖顶部多行选区下锚、中部选区上锚与全屏选区防裁切；`tests/editor/text-editor-selection-target-ui19.spec.tsx` 覆盖 CodeMirror 拖拽过程抑制弹窗与松手后按完整多行下缘定位。
- 📚 **README 与发布日志全面焕新**：撤下旧版演示视频，重拍全套 8 张适配 DSH 0.3.0-rc.1 的新版截图（主页主图改为多层级运行中子代理 + 任务拓扑），精简核心功能介绍、突出双模式文件树 / 拖拽上传 / 多选压缩下载与高度自定义设置入口，并同步补全内置生态插件目录。

### v0.34.1

- 🩹 **侧边对话页的「安装并启用官方插件」按钮在 DSH 0.3.0 上可用**：0.3 的 Remote 网关按参数个数校验，`pluginManager/listBundles` 的 options 虽然声明为可选，但零参数调用会被拒绝并报 `expected 1 argument(s), got 0`，于是按钮永远停在「Install failed」。现在按 0.3 的调用约定传空对象，并加用例钉住实参。
  - 🧪 测试：`tests/sidechat/sidechat-install.spec.ts` 断言 `listBundles` 收到 `{}`。

### v0.34.0

- 🖱️ **所有文件预览都能手动刷新**（[#501](https://github.com/omdsh-dev/DSH-better-sidebar/pull/501)，@huaruoji）：刷新按钮此前只在会向上报告 toolbar 的文本查看器（Markdown / HTML / 代码）出现，PDF、图片、二进制下载这类不挂 toolbar 的预览器没有任何重载入口。现在按钮只隐藏无路径的空态页签；磁盘上的文件更新后点一下就能重新读取，文本草稿的未保存确认逻辑不变。
  - 🧪 测试：`tests/editor/editor-refresh.spec.tsx` 新增不报告 toolbar 的 viewer 用例——按钮渲染、不出现 Preview/Save 控件、点击后重新加载。

- 🪟 **Windows + Git Bash / MSYS 的盘符路径能正确打开**（[#566](https://github.com/omdsh-dev/DSH-better-sidebar/pull/566)，@wang-kaopu）：`/e/project/foo.py`、`/c/Users/...` 这类 MSYS 写法此前被当成当前盘下的 `C:\e\...`，`realpath` 直接 ENOENT；现在映射为 `E:\project\foo.py` / `C:\Users\...`。WSL 会话保持更高优先级，`/tmp/...`、`/ab/...`、裸 `/e` 与非 Windows 平台行为不变。
  - 🧪 测试：`tests/files/session-path.spec.ts` 覆盖大小写盘符、WSL 优先、非单字母路径不误判。

- 🧪 **DSH 0.3.0-rc.1 适配**：14 条 DSH peer 与 `engines.dsh` 抬到 `0.3.0-rc.1`（`<0.4.0`），Cordis `4.2.0`、schemastery `3.20.0`、group/include `1.2.0`，CI 钉版、安装脚本、e2e 默认宿主与基线测试同步。桌面文件能力从 `remote.session` 迁到 0.3.0 的 `remote.desktopFiles`（`canOpen` / `applications` / `open`，按服务全名 `ctx.get('remote.desktopFiles')` 读取，嵌套读会命中 Cordis 注入闸门被吞成「无此能力」），「在外部应用打开 / 在文件管理器显示」恢复可用；`ArraySessionData` 改为绑定 `sessionData` 服务，detached 测试夹具传入显式 stand-in。侧边对话在 0.3 改由宿主会话面板承载，官方插件自带的 guide 卡片会被隐藏，统一走本插件的一键 fork（避免无轮次会话上卡在「正在打开对话…」）。这一版只服务 `0.3.0-rc.1+`，0.2.3-alpha.4 宿主请固定 v0.34.0-alpha.4。

- 🎛️ **侧边对话输入框里的动作与宿主控件同一规格**：新建、切换、保存三个按钮从 26×26 / 14px 常规图标改成宿主 composer 次要控件的 32×28、8px 圆角、16px 中等字重图标，按钮之间也用宿主的 12px 间距，不再像一排缩小版控件；空间不够时仍折叠成一个「…」。保存动作的菜单图标同时换成宿主 primitives 的同一套字形。
  - 🧪 测试：`tests/e2e/official-engine.e2e.ts` 钉住三个按钮 32×28 且图标 16×16。

- 🩹 **文件右键菜单的「在应用中打开」不再出现两个箭头**：0.3.0 起宿主 `MenuRow` 会为带子菜单的行自己画右侧 chevron，插件旧代码又在标签里补了一个；现在标签只保留文字，箭头统一由宿主 primitive 负责。
  - 🧪 测试：`tests/files/file-tree-open-in-app.spec.tsx` 断言该行只有一个 `chevron-right`。

- 🎨 **全插件 UI 控件统一、平面视觉规范与巨石样式表拆分**：`src/client/ui/` 补齐 `Dialog`（尺寸档位/头部/警告态）、`ActionButton`（`link` 变体与 `xs` 尺寸）、`IconButton`（`xs` 尺寸）、`SelectMenu`（`sm` 紧凑档位与对齐）、`Tabs`（`underline` 下划线变体）、`TextInput` / `TextArea`（`sm` / `noDrag`）与 `SearchField`（内建 `onClear`），`MenuSurface` 默认携带 `role="menu"`。全插件消除裸 `<Modal>`、裸 `<select>`、裸 `role="menu"` 与分散的自定义按钮实现，统一流内纯平面（`box-shadow: none` 或 `inset` 边线）+ 浮层/弹出层 `--dsw-shadow-lv2/lv3`（`--ds-sidebar-shadow-floating/popover`）阴影分级策略，并将三大单文件样式表（`sidebar.module.css`、`tasks-graph.module.css`、`timeline.module.css`）按领域拆分，同时移除零散的非 token 自定义 CSS 变量。
  - 🧪 测试：新增 `tests/contracts/ui-consistency.spec.ts` 门禁，锁定裸 `<Modal>` / 裸 `<select>` / 裸 `role="menu"`、`role="tablist"` 白名单、阴影 token 策略、自定义 CSS 变量白名单与单样式表行数上限。

- 🧹 **清理历史死代码与过期导出子路径**：移除长期未使用的 `./client/api` 导出子路径、第三方 registry 打包渠道脚本与无调用的内部兼容层；外部插件公共服务面（`ctx.betterSidebar`、`dsh-better-sidebar` 与 `dsh-better-sidebar/client/service`）保持完全向后兼容。

- 📁 **源码与测试按领域目录重组**：将 `src/` 整理为 `src/shared/`、`src/host/`、`src/client/<domain>/`，`tests/` 按领域归类并同步更新开发与接入文档，运行时行为不变。

- 🏷️ **Git 面板分组标题的计数徽标恢复，并随位数自适应宽度**（[#1370](https://github.com/omdsh-dev/DSH-better-sidebar/issues/1370)）：0.34 的分区堆叠重构后，分组标题的计数退化成了纯数字文本（`.countPill` 的徽标样式还在，但类名没有再挂上）。现在计数重新用上这个徽标，宽度也不再写死 20px：一位数仍是 20px 的方形徽标，二至四位数按内容撑开；左右内边距统一 4px，与同行 20px 图标按钮给 12px 图标留出的间距相同，数字水平、垂直都居中。
  - 🧪 测试：`tests/git/changes-tab.spec.tsx` 新增 CSS 契约用例，钉住 `.countPill`、标题头恢复 12px 加粗无边框且没有 hover 底色，以及提交框的 focus 覆盖。
  - 🖱️ 同源回归的标题头一并恢复 v0.33：12px 加粗主色文字、无边框、无 hover 底色，右侧动作与「全部暂存」只在 hover 时出现；折叠「提交图」保持整宽；单文件差异预览默认展开；底栏分支 / 同步控件左对齐并保留圆角。
  - ⌨️ 提交框聚焦时不再在框内画第二圈 outline；提交图的分支选择箭头改为自带图标并留 8px 右侧内边距。
  - 🧪 测试：`tests/git/changes-tab.spec.tsx` 新增 CSS 契约用例，钉住 `.countPill` 用 `min-width` + `padding` + `inline-flex` 居中而不是固定宽度，并钉住分组计数确实带着这个类。

- ⚡ **高刷屏下常驻帧循环不再按面板刷新率跑**（[#1355](https://github.com/omdsh-dev/DSH-better-sidebar/issues/1355)）：插件里唯一一条自调度的常驻 rAF 循环——宿主页面自己施加了页面级 transform 时启用的降级视口同步——此前每帧都跑，于是 300 Hz 屏上就是每秒 300 次 `getBoundingClientRect` 加一次祖先链 `getComputedStyle` 走查，渲染线程被强制布局占满、输入事件排在后面（中文输入法候选框要等一拍、字符成批涌出）。现在它跑在新的常驻循环守则 `createFrameLoop` 里：每秒至多 60 趟、页面隐藏时零趟、几何对齐后立刻停。挂载时的几何探针也不再因为面板晚一帧渲染就永久放弃（有界等待 120 帧）。一次性帧请求（拖拽合帧、布局后补测）与有界动画（任务卡 tween、图谱 glide）保持原样，高刷屏上的动画仍按面板刷新率播放。
  - 🧪 测试：`tests/frame-loop.spec.ts` 用确定性帧驱动钉住节拍（300 Hz 下裸循环 300 趟/秒、守则 60 趟/秒；60 Hz 面板不变；144 Hz 取整成 48；隐藏时 0 趟）；`tests/steady-state.spec.tsx` 新增 rAF 站点清单与常驻循环归属清单，新增裸站点或把常驻循环改回裸 rAF 都会红。

- 🩹 **设置读取完成前，右侧栏不再按默认值自行弹出**（[#923](https://github.com/omdsh-dev/DSH-better-sidebar/issues/923)）：两个「有新子代理 / 新后台任务时自动打开」开关的默认为开，而远程 / 平板客户端要等几秒才拿到设置文档；这段时间里任务列表一变，已经关掉开关的用户也会被无手势展开到任务管理页（1024 平板实测）。现在两条自动打开只在设置读取落地后才判断，读取期间的那次变化直接丢弃、不补开；读取失败仍按默认值回退。开关语义与宽窄屏行为不变；设置里这条开关的说明文案同步为「手机 / 平板 / 窄屏」。
  - 🧪 测试：`tests/sidebar-auto-activation.spec.tsx` 新增「设置未就绪不激活」「未就绪的那次变化不补播」「就绪后仍按开关决定」三例；`tests/state.spec.ts` 钉住就绪标志只在真正应用设置文档后翻转。
- 🧭 **设置「侧边栏内容」列出宿主注册的页面**（[#874](https://github.com/omdsh-dev/DSH-better-sidebar/issues/874)）：网格此前只枚举本插件自己的 tab 注册表，DSH 自带的终端 / 浏览器 / 文件页，以及第三方直接注册进宿主 `sidebarRightTabs` 的类型既不显示、也无从关闭，计数与右侧栏实际内容对不上。现在网格读取宿主注册表的 `entries()`，把不属于本插件的页面类型一并列出（宿主契约里声明了资源 glob 的是文件查看器，仍归「文件预览」一侧，不在这里充数；标题优先取该类型的开始页卡片，其次取它的页面地址标题，卡片标题抛错时退回 kind），把它们收进网格末尾一行默认折叠的「由 DSH 或其他插件注册」，展开才显示，并在展开区说明本插件无法在这里关闭；网格行距同时收紧。宿主注册表只有注册者能释放自己的 kind，没有按 kind 的可见性开关，DOM 层隐藏又发生在打开之后（快捷键 / 工具仍会打开），所以真正的关闭仍需宿主侧能力；「编辑器」卡片现在注明关闭后文件页由 DSH 自带实现接管。
  - 🧪 测试：`tests/native-host-tabs.spec.ts` 覆盖过滤本插件注册与文件查看器类型、开始页卡片标题优先、页面地址兜底、标题抛错兜底与订阅生命周期；`tests/side-card-section.spec.tsx` 覆盖宿主清单默认折叠、只读卡片不增加开关、计数包含宿主类型与编辑器卡片说明；`tests/e2e/host-tabs-settings.e2e.ts` 在真实宿主上钉住宿主行出现、只读与插件行开关数。

- 🩹 **Git 面板切换分支恢复可用**（[#1362](https://github.com/omdsh-dev/DSH-better-sidebar/issues/1362)）：切分支此前调用 `git checkout --end-of-options <branch>`，而 `checkout` 并不实现这个哨兵——2.43.0 实测把两个操作数都当成 pathspec 拒绝，于是任何分支都切不过去。现在改用本来负责切分支、且支持该哨兵的 `git switch --end-of-options <branch>`；`-` 开头的分支名仍只作为操作数，不会被解析成选项。
  - 🧪 测试：新增 `tests/git-checkout.spec.ts` 钉住交给 git 的 argv——切分支必须是 `switch --end-of-options`，且 `-f` 仍排在哨兵之后；不依赖旧版 git 也能拦住回归。

- 🩹 **UTF-16/UTF-32 文件首次分页预览不再乱码**（[#1303](https://github.com/omdsh-dev/DSH-better-sidebar/issues/1303)）：首次加载也按实际编码保留完整换行，后续页不会从半个字符开始；第一次打开与刷新后的内容保持一致。

- **减少后台编辑器的布局开销**。原生编辑器页签隐藏时暂停插件的尺寸观察和布局测量，重新显示时恢复测量并保留未保存编辑。[#1311](https://github.com/omdsh-dev/DSH-better-sidebar/issues/1311)

- **开始页和侧栏卡片设置**现在可以显示第三方卡片提供的纯文本说明。某张卡片的说明无效或读取失败时，其余卡片仍可正常使用。[#1277](https://github.com/omdsh-dev/DSH-better-sidebar/issues/1277)

- ⚡ **流式输出时不再被一条 `:has()` 规则拖慢**（[#1365](https://github.com/omdsh-dev/DSH-better-sidebar/issues/1365)）：底部工作台「宿主右侧栏全屏时收起」这条规则原来写成 `body:has([data-sidebar-right-panel="fullscreen"])`。`:has()` 的失效集合只能向上标脏，而 `body` 是任何一次 DOM 变更的祖先——于是流式输出的每一帧都要重新求值这条规则、并把工作台的后代重新匹配一遍：长会话下单次 DOM 变更的样式重算被抬到 40–51ms，同一页面删掉含 `:has()` 的规则后只剩 1.6–4.2ms（issue 实测）。现在 Shell 把宿主的全屏态镜像成 `<body data-dsh-sidebar-fullscreen>`，规则改成普通属性选择器，失效集回到 O(1)；任务行的终止确认态（`data-armed` 提到行上）与文件树相邻高亮行的合并（`explorerRowRevealedNext`）两处 `:has()` 也一并改成由渲染时已知的状态驱动。视觉不变，展开状态与交互语义照旧。
  - 🧪 测试：`tests/right-panel-fullscreen.spec.ts` 覆盖全屏态的读取、跟随、只在答案变化时写与卸载摘标签；`tests/css-has-invalidation.spec.ts` 禁止任何 `:has()` 以 `body`/`html`/`#root` 为主语，并钉住三处替换的接线；`tests/file-tree-reveal-scroll.spec.tsx` 新增相邻高亮行合并三例；`tests/e2e/perf-style-recalc.e2e.ts` 在同一页面 A/B 量出「多一条文档级 `:has()`」的每次样式重算增量。

- 🪟 **启动页「调整顺序」的箭头不再回弹，连点也能累积**（[#1339](https://github.com/omdsh-dev/DSH-better-sidebar/issues/1339)）：此前每次按下箭头都立刻发一次设置写入，而一次写回要数秒；写回的响应（或随之而来的设置刷新）带的还是按下前的顺序，列表于是被那份旧文档覆盖回去，同一渲染里的多次连点又会算出同一个结果。现在按下先落到本地 store，连点在同一个渲染里也逐次累积；同一串连点合并成一次写入，写回只采纳文档的其余字段——本次对话框改的顺序、显隐、行数与开关始终以本地为准。设置路由 4–6 秒的往返属于宿主侧，另行跟踪。
  - 🧪 测试：`tests/native-guide.spec.tsx` 新增「连点累积并合并为一次写入」与「旧文档写回不回滚顺序」两例；`tests/guide-layout.spec.ts` 覆盖单步移动与越界边界。

- 🧰 **文件树工具条与列表下方有了外部扩展点（`registerTreeToolbarAction` / `registerTreeDock`，新能力 `'treeToolbarActions'` / `'treeDocks'`）**：文件树顶部那一行（搜索 / 刷新 / 排序 / 上传文件 / 上传文件夹）此前没有任何外部插槽，code studio 这类插件只能靠「每次升级后重写 `lib/client.js`」把「启动 / 停止」塞进去；文件列表下方也被上传遮罩与搜索结果独占。现在工具条右侧可加纯图标按钮（`label` / `title` 支持 thunk，`icon` 可返回按 `size` 渲染的组件，`pressed` 映射 `aria-pressed` 与激活底色，`disabled` 在飞行期间叠加），列表下方可停靠插件自己的面板（终端 / 控制台，收到 `{ sessionId, root, visible }`）。两者都按 `order` 排序、用 `when` 自行隐藏，`when` 抛错只隐藏该注册；`onAction` 抛错 / reject 以 `error.message` 落进文件树错误条，同一动作飞行中的重复点击被忽略，且全部外部按钮在此期间禁用。**树只提供入口与失败出口**：启动进程、写文件与二次确认都由注册方负责。[指南 §7.6](docs/external-plugin-guide.md)
  - 🧪 测试：`tests/tree-actions.spec.tsx`（两个注册表的 features / 排序 / 重复 id / 过期 disposer、按钮位置 / 共享 context / late 注册 / `when` 与抛错 / `pressed` / `disabled` / 组件图标 14px / 飞行中互斥 / 错误条 / `visible: false` 不触发 / 停靠排序与位置），`tests/consumer-types.ts` 覆盖新公开类型与四个方法。

- 🗨️ **文件树右键菜单新增「添加到对话」**：文件或目录行右键即可把该行的**绝对路径**以纯文本追加到当前会话的输入框草稿；草稿里已有引用 chip 时走宿主的 span 通道，不会把 chip 拍平。工作区之外的路径同样可用——工作区相对的 `@` 语法覆盖不到这里，绝对路径可直接交给模型或手工编辑。菜单行只在调用方接线时出现，外部 tab 组件与旧挂载点的菜单保持原样。
  - 🧪 测试：`tests/path-in-chat.spec.ts`（空草稿 / 有文本的分隔、已有 chip 走事件、服务缺失 no-op）与 `tests/file-tree-add-to-conversation.spec.tsx`（文件行 / 目录行、未接线不渲染）。

- 🧷 **底部工作台的空面板卡片可滚动**（[#1086](https://github.com/omdsh-dev/DSH-better-sidebar/issues/1086)，贡献者 PR [#1226](https://github.com/omdsh-dev/DSH-better-sidebar/pull/1226) @whalestar-doc）：面板高度不足时，可打开类型卡片的网格原来被 `overflow: hidden` 裁掉最后一行，用户看不到也点不到；现在内容超出时网格滚动，矮面板 / 窄栏里的所有类型都能到达。
- 🩺 **Git 状态刷新失败保留真实原因**（[#1189](https://github.com/omdsh-dev/DSH-better-sidebar/issues/1189)，贡献者 PR [#1226](https://github.com/omdsh-dev/DSH-better-sidebar/pull/1226) @whalestar-doc）：客户端不再吞掉异常，抓到的错误先以 `console.warn` 输出，排查「加载失败」时能区分缺 git、超时和仓库错误；界面文案不变。

- 🩹 **补齐盘符路径的其余根写法**（[#1329](https://github.com/omdsh-dev/DSH-better-sidebar/pull/1329) 的后续）：`//E:/...`、`\\E:\...` 会先被当成 UNC 根、`\E:\...` 会先被拼成 `C:\repo\E:\...`，这三种写法此前仍报「文件不存在」。归一现在发生在解析之前，四种根写法统一回到 `E:\...`，真实 UNC 根（无盘符）不受影响。
  - 🧪 测试：`tests/worktree-address.spec.ts` 的用例扩展到四种根写法与单反斜杠变体，并锁定真实 UNC 根不回归。

- 📄 **单次提交现在能看文件内容**：Changes 的「内容」页签以前对提交只显示「此视图暂无内容」——提交目标根本不携带文件路径。现在选中任一提交后，「详情」页签列出该提交改动的全部文件与增删行数，点任意一行即在「内容」页签打开该文件在该提交里的完整内容（`git show <hash>:<path>`）；文件在该提交里被删除时显示「删除前」的内容并标注，二进制文件给出明确说明而不是一片空白；提交来自子仓库（容器工作区）时，文件内容也在该子仓库里读取，不会误报「已删除」。
  - 🧪 测试：`tests/changes-tab.spec.tsx` 覆盖文件清单、默认文件与行点击切换；`tests/git-commit-info.spec.ts` 覆盖提交元数据解析与真实仓库读取。

- 🧾 **提交详情对每个提交都完整**：详情卡片以前只由 Git Graph 提供数据，从历史列表点开的提交会显示「未选择提交」，Graph 选中 A、预览 B 时还可能显示错位的详情。现在详情按当前预览的提交取数（Graph 已加载则直接复用，否则向宿主取 `git.commit-info`），并补上文件数与 `+n −m` 汇总。

- 🗑️ **Git 面板「未暂存」行可以在原位放弃更改**（[#1371](https://github.com/omdsh-dev/DSH-better-sidebar/issues/1371)）：每一行的动作按 VS Code 源代码管理的顺序排成一对——左边「放弃更改」，右边「暂存」。点左侧按钮只丢弃该文件的工作区改动（后端按索引还原，`git checkout -- <path>`），所以同一个文件已暂存的那一半原样保留；未经跟踪的新文件与冲突文件不给这个按钮（它们没有可还原的索引条目，交给 git 解析冲突）。放弃是破坏性且不可恢复的，因此一律先弹确认框、写明路径；取消则文件不动。
  - 🧪 测试：`tests/git-scm.spec.tsx` 钉住行的动作顺序（左放弃 / 右暂存）、新文件与冲突行不出现该按钮、取消不写入、确认只调用 `git.discard` 且不附带任何暂存动作；真实宿主 lane 的 `tests/e2e/git-discard.e2e.ts` 在临时仓库里确认「已暂存的内容保留、未暂存部分被丢弃」。

### v0.34.0-alpha.4

- ⚡ **长会话里缩放窗口，空白会话兜底入口不再跟着烧测量**（[#1340](https://github.com/omdsh-dev/DSH-better-sidebar/issues/1340)）：`dock-fallback` 的窗口 resize 监听是常驻的，而入口没渲染（非 blank 会话 / 会话头已经有入口）时它也照跑一遍 `measure()`——最多 100 步、每步 5 个采样点的 `elementsFromPoint` 命中测试，命中的元素还要逐个 `getBoundingClientRect()` + `getComputedStyle()`，代价正比于聊天记录的 DOM 规模。实测 47k 元素的长会话里，一次 resize 期间 12,064 次 rect 读取（占全过程的 73%）来自这里；同一段 5 次 resize 的 JS 耗时 16.5ms，把命中测试置空后降到 3.4ms（−79%）。现在入口没渲染时只更新「会话头那套入口是否还在场」（一次 `querySelectorAll`），坐标等入口重新可见时由 `rendered` 那条 effect 现场补测；周期表的门控口径不变。
  - 🧪 测试：`tests/dock-fallback.spec.tsx` 新增三例——未渲染时 resize 不做命中测试走查、渲染中 resize 仍跟随锚点重排、未渲染时仍能发现会话头入口离开并在下一次 resize 把入口补上。

- 🪟 **修复聊天里的 Windows 盘符路径被折叠成 `\E:\...`**（[#1304](https://github.com/omdsh-dev/DSH-better-sidebar/issues/1304)）：模型和 Markdown 常把 Windows 绝对路径写成 `/E:/repo/README.md`，`resolveAddressPath` 先把前导 `/` 当 POSIX 根原样保留，再按 Windows 分隔符折叠，于是得到 `\E:\repo\README.md`——盘符不再位于路径开头，宿主按自己的当前盘解析（`C:\D:\repo\...`）必然 ENOENT，侧栏只能报「文件不存在」。现在折叠分隔符后会剥掉盘符前的多余根分隔符，`/E:/...` 与 `\E:\...` 都回到 `E:\...`；POSIX 的 `/C:/...`（在那里是合法目录名）与 UNC 根保持原样。
  - 🧪 测试：`tests/worktree-address.spec.ts` 新增盘符前导根用例，覆盖 `/D:/...` 与 `/D:\...` 两种拼写、经 `fileParamsOf` 的 `session//D:/...` 地址、无盘符的 rooted 路径，以及 POSIX base 下不变。

- 🧪 **DSH 0.2.3-alpha.4（alpha 线）适配**：14 条 DSH peer 与 `engines.dsh` 抬到 `0.2.3-alpha.4`，Cordis `4.2.0-alpha.3`、group/include `1.2.0-alpha.3`、schemastery 同步，CI 钉版、安装脚本、基线测试与支持线文档一并更新。宿主把 `@deepseek-ai/dsh-session` 收窄为纯接口（`Session`/`SessionStore` 不再是值），测试改用 `checkSessionLog` + `Session.fromData` 重建原语义；浏览器 bundle 不能 value-import `foldSurface`，改为宿主入口注入。这一版只服务 0.2.3-alpha.4+，更早的宿主请固定 v0.34.0-alpha.3。

- ✨ **侧边对话全面改用官方插件的后端**：官方 `@deepseek-ai/dsh-client-ui-sidechat` 成为唯一实现，插件自建的 subagent 后端与它带来的第二套转录、输入框和线程绑定全部退役。
  - 分叉走宿主 `sidechat.fork`（从当前进度分叉、不允许嵌套），每个侧边对话是官方 Tab 的一页，转录、composer、模型、队列与会话面板列表都由宿主绘制——「每个会话单独一页」因此成为默认行为。
  - 点侧边栏的 Side Chat 卡片即直接分叉并打开新对话，没有中间页；未安装或未启用官方插件时才进入安装页，一键安装并启用（已安装则只启用），按结果提示刷新页面或重启 DSH。
  - 关闭 Tab 只是关视图：对话仍在宿主会话面板的 Side conversations 分组里，点一下即可重开。
  - 侧边对话 composer 左侧提供「新建 / 切换 / 保存为新会话」三个图标，宽度不够时自动折叠成一个「…」菜单；宿主自带的权限模式与模型选择器在侧栏里优先折叠成图标，把位置留给输入区。
  - 「切换」列出同一源会话的全部侧边对话；「保存为新会话」用 `sessions.fork` 把该对话提升为顶层普通会话并沿用标题。划选、线索、改写入口照旧预填草稿，直接写进官方 Tab 的宿主 composer。
  - 移除 `/sidebar/api/sidechat.*` 路由、侧聊推送 WebSocket、自绘转录/输入框与图片路由，以及「引擎」「页面模式」「发送键」三个设置项；`ctx.betterSidebar.registerSidechatSurfaceAdapter` 一并退役——官方转录由宿主渲染，插件不再拥有可挂载的行。

### v0.34.0-alpha.3

- ✨ **增强版「时间线」Tab（替代官方 Timeline 界面）**：当安装官方 `@deepseek-ai/dsh-timeline` 插件时，自动在原位接管其右侧栏页签体，保留官方全部数据源、`timeline_*` 工具、报告调度、`TaskDock` 进度条、对话内进展卡片与 `/timeline` 命令入口，采用全套侧边栏统一 UI 组件重构为「统一任务层级 + 时间脉络」视图：
  - 🌲 **统一任务层级视图（串行树 + 原生并行泳道）**：整合为单一清晰视图，L0 计划总览展示状态徽章、连续分段进度条、真实活跃工作时长与剩余时间预估；L1 主阶段采用抬升标题栏与 `2px` 底部进度线，L2+ 串行子任务保留清晰树形折线，并行任务组原地并排展开为双栏泳道（窄屏自动回落单栏）；支持页内快速切换折叠等级与行内悬停暂停/继续、快速讨论。
  - 📰 **双栏结构化时间脉络（报告 + 任务演进 + 讨论）**：按日期分组、左侧固定时间标尺与语义清晰的时间轴，将周期报告（支持展开下级 `4h → 1h → 15m` 汇总）、叶子任务演进与讨论融合到同一条逆序时间流，使用真实活跃区间（`ranges`）与休止间隔分隔线；报告周期标签采用中性层次色，语义色严格保留给状态与待操作提醒。
  - 🪟 **统一组件重构的详情浮窗与导入删除弹窗**：点击任意计划、任务或报告打开可拖拽调大小的详情浮窗，顶栏集中承载状态、优先级（`P0`–`P3`）与暂停/继续操作，正文采用侧边栏统一 `FactList`、`Callout`、`SectionHeader`、`ListRow`、`Disclosure`、`StatusBadge` 与 `Dialog` 组件，支持 Markdown 全量渲染、改动历史、关联报告跳转、逐目标草稿持久化、底部讨论抽屉与 `.timeline.json` 导入导出/删除。
  - ⚙️ **设置可配默认折叠等级**：侧边栏设置「标签页 → 时间线（官方插件增强）」支持随时开关接管（关闭即恢复官方原版界面）与配置默认折叠等级（默认开启最高等级折叠：完成的主任务默认折叠子任务，亦可选仅折叠已完成叶子任务或全部展开）；八种官方语言词典同步。

- ✨ **opencode-go 这类按会话路由的供应商下，「生成提交信息」不再恒失败**（[#1278](https://github.com/omdsh-dev/DSH-better-sidebar/issues/1278)）：`git.suggest-message` 调用 `ctx.llm.stream` 时没有传 `sessionId`，而适配器只在它存在时才写传输层元数据——opencode.ai 的网关要求 `x-opencode-session` 头，缺了就直接回 `400 MissingSessionID`，这条辅助调用因此必现失败（直连 OpenAI / DeepSeek 不校验该头，所以一直没被发现）。现在路由把会话 id 透传进 `llm.stream`；同时空消息分支会带上 `finish.failure.message`，报错不再只剩一句 `finish=error`，400 的真实原因能直接看到。
  - 🧪 测试：`tests/git-suggest-route.spec.ts` 新增两例——`llm.stream` 收到请求自己的会话 id；失败的 finish 把供应商原文带进错误文案（`finish=error: …`）。

- **修复线索文件搜索、分享导入和 Windows 工具安装**。文件搜索还有下一页时不再提前显示最终总数。线索存储路径被普通文件占用时，导入预览会报告存储错误。Windows 安装依赖时优先使用系统自带的 tar，以支持带盘符的归档路径和 ZIP 包。[#1271](https://github.com/omdsh-dev/DSH-better-sidebar/issues/1271)

### v0.34.0-alpha.2

- 🧪 **DSH 0.2.3-alpha.3（alpha 线）适配**：14 条 DSH peer 与 `engines.dsh` 抬到 `0.2.3-alpha.3`，Cordis 依赖线同步到 `4.2.0-alpha.2`。宿主把 Client 包的浏览器实现移到了 `./client` 子路径，插件的组件引入与构建外部表随之上移；子会话描述符只接受 `mode/provider/label`，侧边对话的模型选择改由子会话自己的 `model/selection` 事件承载。这一版只服务 0.2.3-alpha.3+，仍在 0.2.3-alpha.2 的宿主请固定 v0.34.0-alpha.1。

- ✨ **侧边对话可以换引擎**：设置里新增「侧边对话引擎」。默认仍是插件内的子会话（点击时刻快照，保留工具树、附件、按线程草稿等行为）；安装官方「侧边对话」插件后可以切到官方实现——在最后完成的回合分叉，消息区与输入区由宿主绘制，起始页卡片、划选、线索与改写入口会把内容预填进宿主的输入框。

- 🪟 **与官方侧边对话插件共存，并接管其页签的对话区**：侧边对话页改用带包前缀的宿主 tab kind，两个插件同时安装时不再互相顶掉页签；官方 `/side` 打开的页签，对话区由本插件绘制（继续复用宿主 Chat 视图），官方页签外壳与标题不变。旧版本已打开的侧边对话页签仍能恢复。

- 🌐 新设置行在七种官方语言下同步；只有检测到官方插件时才显示「官方实现」选项；官方引擎补了端到端用例。

### v0.34.0-alpha.1

- 🩹 **侧边对话关闭 Tab 再打开后「发不出去」**（[#1265](https://github.com/omdsh-dev/DSH-better-sidebar/issues/1265)）：关闭侧边对话 Tab 会把线程会话归档，而宿主会拒绝归档会话的每一次唤醒——消息显示已接受，随后静默结束为 `blocked`，既没有回答也没有任何提示。现在关闭 Tab 只释放运行时、不再归档；已经处于归档状态的线程在重新绑定或发送前会自动解除归档（重开 Tab 会恢复原对话）；万一仍被宿主拒绝，转写里会补一行「本轮被宿主阻止」的说明，不再毫无反馈。

### v0.34.0-alpha.0

- 🎛 **Git 页的 Changes 与 Graph 可以拖动改高度**：两个分区与「线索收集」共用同一套可拖动堆叠，中间的分隔柄支持鼠标与触控拖拽，也可以按 Home / End / ↑ / ↓ 调整；各自内部滚动，只剩一个分区时不显示分隔柄。分区比例不写入设置，刷新后回到默认。

- 🎨 **界面组件收敛到同一层**：任务窗口、侧边对话的附件与图片、标签页与预览（diff、终端、媒体 / PDF / 大文件）、文件树外壳的字段、行、空态、错误态、下载链接与开关改用同一套共享组件，信息层级、可访问性与主题令牌一致；行为与文案不变。

- 🧷 **PC 端文件树的右键菜单恢复**（贡献者 PR [#1222](https://github.com/omdsh-dev/DSH-better-sidebar/pull/1222) @whalestar-doc）：右键菜单没有声明 `contextual`，宿主按普通菜单处理，`contextmenu` 之后不渲染；补上声明后与宿主自己的右键菜单一致。

- **减少 Git 提交图加载更多历史时的去重开销**（[#1063](https://github.com/omdsh-dev/DSH-better-sidebar/issues/1063) 第 5 项；贡献者 PR [#1241](https://github.com/omdsh-dev/DSH-better-sidebar/pull/1241) @ai-zen-future）。追加一页时按完整提交哈希为已加载历史建立集合，再按原顺序追加新记录。整页重复时也会继续推进分页游标。

- 🧪 **DSH 0.2.3-alpha.2（alpha 线）适配**：14 条 DSH peer 与 `engines.dsh` 同批抬到 `0.2.3-alpha.2`，Cordis 依赖线同步到 `4.2.0-alpha.1`。宿主删除了 `@deepseek-ai/dsh-llm` 的 `./brand` 子路径，类型改从 `./types` 引入；目录投影的权威事件从 `working-directory/change` 换成 `workspace-root/change`，侧边对话的 cwd 边界戳记与工作树跟随随之调整；同时删除了所有旧宿主兼容分支（准入 `requestRejection` 回退、旧目录事件、旧 `data-slot` 锚点、`getOrigin` 探测）——这一版只服务 0.2.3-alpha.2+，更早宿主固定 v0.33.0。

- 🎛️ **紧凑划选菜单**：操作菜单与译文面板分开定宽；改写悬停时向有空间的一侧展开二级浮层，也支持点击与键盘进入。窄屏仍保持侧弹，必要时覆盖部分主菜单。翻译结果的「返回 / 复制」改为并排底栏，长译文单独滚动。

- 🧭 **开始页更直观**：「线索收集(beta)」用一行说明其用途——本地文件、飞书与 GitHub 的上下文信息中心；「侧边对话」移除 beta 标识。默认位置交换侧边对话与新建终端，用户已保存的自定义顺序不变。

- ✨ **划选操作可配置**：统一文件编辑/预览与线索正文/评论的划选菜单；支持总开关、逐项开关、主菜单及改写类型排序、内置提示词编辑/恢复和自定义操作。改写收进二级菜单（扩写 / 去 AI 味 / 缩短 / 续写），默认在新的侧边会话立即执行，也可先填草稿。
  - **改写直接更新原资源**：本地文件直接编辑原路径；远程正文沿用来源保存能力。只读内容、评论和当前有未保存编辑的表面不提供改写。
  - **独立翻译**：直接调用宿主 LLM，不创建会话、不修改原文；译文留在划选浮层，可复制与重试。模型可独立配置，目标语言默认跟随当前界面语言。
  - **明确插入目标**：「插入主会话 / 插入到侧边」仅填写草稿并保留来源，不发送；划选打开的侧边会话在宽屏浮动，手机窄屏以 Tab 打开。文件标签页恢复为与「本地文件」一致的文件夹图标。

- ✨ **侧栏细节改进**：内容加载使用居中的环形动画，尊重减少动态效果偏好；转为浮窗后移除原标签页，草稿与滚动位置不变；浮窗边缘稍加粗，文件预览与线索收集使用更清晰的独立图标。
  - **选区保留来源**：线索正文或评论的「选择并插入」同时携带稳定 `dsh-clue` 引用和选区原文，模型能识别来源；保存引用失败时保留选区供重试，不发送消息。
  - **设置入口对齐**：标签页、文件预览开关旁始终保留设置按钮；无设置项时禁用，有设置项时即使功能关闭也可配置。开始页「更多」新增「侧边栏设置」。

- 🧭 **新增「线索收集」Tab：把文件、飞书任务/文档、GitHub issue 与 PR 收进一处，用统一浮窗预览与编辑**：右侧栏多出一个 tab，顶部一条来源分段（本地文件 / GitHub Issues / GitHub Pull requests / 飞书文档 / 飞书任务，最后选中的来源会记住），其下是范围栏（当前仓库或工作区，可切换）与共享 `SearchField`；列表行 30px，行内动作只在悬停或键盘聚焦时出现（触控恒显且 44px）。
  - **资料类型随栏宽切换**：宽栏横排显示各来源的图标和名称；窄栏保留紧凑下拉。资料浏览和包内添加共用这套控件，调整栏宽不会切换来源。
  - **资料与资料包采用 VS Code 式可调分区**：多个区块可各自展开、同时显示；用鼠标、触控或键盘上下调整分隔柄。布局写入插件设置，折叠不丢失搜索、列表位置和草稿。
  - **统一浮窗**：详情、包管理、添加成员、来源配置、新建包与分享都由同一个 `windows` 宿主承载（`FloatingWindow` 记忆位置与尺寸、支持最大化）。详情里预览与编辑是两个页签，读取与写入分两条路径：打开只读预览，`clues.loadEdit` 只在点「编辑」时发生，保存永远基于编辑文档自己的基线。
  - **稳定引用**：tab 内与输入框里的 @ 都只落 `[[dsh-clue:…]]` / `[[dsh-cluepack:…]]` / `[[dsh-clue-snapshot:…]]` 这类稳定 token，跨会话、跨工作区都能解析回同一条线索。
  - **`.cluepack` 分享**：按包或单条线索导出 / 导入，`references` 保留原引用；导入前给出可解析 / 不可解析的预览，未落地的行不写入。
  - **来源运行面**：共享来源 runtime 负责依赖安装与连接授权（GitHub 走 `gh`，飞书走 lark-cli 设备码），表里逐来源显示就绪 / 缺依赖 / 未授权；状态只在显式读取时刷新，不轮询、不自动登录。新增依赖 `uqr` 0.1.3，把授权提示里的 `prompt.qr.uri` 渲染成可扫的二维码。
  - **公共扩展面**：宿主 Cordis 服务 `betterSidebarClues` 与浮窗能力一起开放（`features` 新增 `clues` / `windowHost`），外部插件用同一套 API 注册线索来源与浮窗，见 `docs/external-plugin-guide.md` §7.1。
  - **GitHub 预览显示头像、名称、分支与红绿变更量**；PR 概览分开显示合并、检查、评审与评论。没有数据时不显示虚假的就绪或审批数量。
  - **少一条栏带**：详情原来在标题栏下还有一整行「本地缓存 · 刷新 · 打开原始来源」。缓存时间收进刷新按钮的 tooltip，刷新与「打开原始来源」并入头部右侧的动作位，正文上方的 chrome 从 5 条压到 3 条。
  - **格式与渲染**：为 Markdown、HTML、JSONL 与代码提供只读预览器；写盘前按磁盘现状还原编码与行尾，客户端只发送 LF。
  - 🧪 测试：新增 `clues-resource-summary`（两行头部、状态点词汇、默认态静默、动作位独立渲染）、`clues-resource-info`（白名单保留 / 拒绝）、`clues-settings-*`（六组导航、来源开关与批次、深链）、`clues-cache-ux`、`clues-pack-windows` 等用例；`tests/side-card-section.spec.tsx` 覆盖开始页接管与线索来源组共存；挂载 lane 在真实宿主 + Chromium 下覆盖线索 tab、浮窗与设置。
  - 🪟 **线索窗口默认停靠在右侧栏**：有会话时，详情、包管理、添加成员、来源配置、新建包与分享直接以右侧栏 tab 打开，不再先弹浮窗；浮窗按钮仍可随时弹出同一个实例（草稿、滚动与导航栈都不重挂），没有会话时保持浮窗。
  - 🔄 **设备码授权自动复查**：点「开始授权」拿到验证码后，设置页按 CLI 自己建议的间隔重发同一次显式轮询——页面隐藏即暂停，完成 / 过期 / 取消即停，连续失败 3 次退回手动；「我已完成，检查状态」按钮保留。runtime 本身仍然不排任何定时器。
  - ✅ **CI 概览可展开且能识别部分结果**：在一次详情读取内显示最多 20 项检查，区分排队、运行、失败、跳过和取消；超出时标明已显示数量并跳转到 GitHub 完整检查。
  - 🖼️ **预览修复**：本地 PNG/SVG 和 Markdown 相对图片可内联显示；飞书文档保留列表和表格。预览选区动作绑定打开它的会话，明确未准入时可以安全重试，不重复产生草稿或消息。
  - 🌐 **i18n 只维护宿主官方语言**：zh / en 内置，ja / de / es / fr / pt / ru 懒加载，跟随宿主当前语言（先精确匹配、再基础语言、最后 en）；此前自带的 14 种第三语言词典与 better-locale 覆盖层一并删除。
  - 🧪 测试：新增共享模式层（`ui-patterns`）与窗口默认停靠、设备码自动复查（含隐藏暂停 / 失败退回）与逐项 check 的读-白名单-渲染三段用例；`window-surfaces` 钉住「默认停靠且重开不改面」。**测试面按「删了再重写」收敛**：线索套件从约 5.0 万行压到约 1.8 万行（63 个冗余 spec 删除，其余保留契约、合并重复变体为表驱动），全仓用例 4432 项通过。

### v0.33.0

- 🧩 **DSH 0.2.3 上 `/sidebar/*` 恢复可用**（关联 [#1204](https://github.com/omdsh-dev/DSH-better-sidebar/issues/1204)）：0.2.3 把 `admit` 的凭据校验委托给嵌套服务 `connection.authentication`，cordis 只允许**显式注入**该服务的调用方读取它；插件此前只注入 `connection`，`admit` 一被调用就抛 `cannot get property "connection.authentication" without inject`，被宿主兜底成空 body 的 400——底部终端 chunk 加载、打开文件、侧边对话全部只剩 `HTTP 400`。现在准入改走 `ctx.inject(['connection.authentication'])` 子 fiber 里的 `admit`；rc.2–rc.5 没有该服务，子 fiber 不激活，继续走 `requestRejection` / 直接 `admit`，旧宿主行为不变。
  - 🧪 测试：`tests/trusted-hosts.spec.ts` 新增「0.2.3 宿主：插件上下文调用 `admit` 抛错、经注入的 provider 上下文放行」三档（放行 / 401 / 403），旧宿主两条路径的既有断言保留。

- 🧷 **Git 详情面板的关闭按钮常驻在 Tabs 同一行的最右侧**（[#991](https://github.com/omdsh-dev/DSH-better-sidebar/issues/991)）：底部面板的「提交详情 / 内容 / 差异」是一条 Tabs，但关闭整块面板的 X 原先画在「内容 / 差异」的页内头行上——切到「提交详情」时它整条头行都不渲染，于是那个页签根本没有关闭入口，只能先切页签再点 X。现在关闭按钮属于 Tabs 那一行：无论选中哪个页签都停在最右端、位置不变，点击关闭的是整块面板；「内容 / 差异」头行里那个重复的 X 已移除。只有一个视图、没有 Tabs 行的预览仍保持原来的头行位置。
  - 🧪 测试：`tests/changes-tab.spec.tsx` 逐个页签断言面板里**只有一个**关闭按钮、它挂在 Tabs 那一行且排在 tablist 之后（行尾），并从「提交详情」页签点击它关闭整块面板。

- 🧷 **空白新会话在右侧栏展开时仍能打开底部工作台**（[#989](https://github.com/omdsh-dev/DSH-better-sidebar/issues/989)）：blank 会话里宿主不渲染会话头 utilities，插件的底部工作台入口只剩右上角那一个备用入口；而它在宿主右侧面板展开时整个不渲染，于是「先开右栏」就再也打不开底部工作台（#1053 修的是正常会话的会话头入口，这一处当时被留了下来）。现在展开态照常渲染，并改锚**面板左缘**——那一格是会话头那一行的右端空位，与收起态入口同一列，不压面板内容。
  - 🧪 测试：`tests/dock-fallback.spec.tsx` 把「展开态不渲染」改成「展开态渲染且锚在面板左缘（756px）」并断言点击仍能打开；`tests/e2e/blank-session-dock-entry.e2e.ts` 新增真实宿主用例：空白会话展开右栏后入口仍在、屏上恰好一个、右缘不越过面板左缘、点击打开底部面板。

- 🗂 **文件树的搜索头与会话页签的分隔线接上同一条线**（贡献者 PR [#1011](https://github.com/omdsh-dev/DSH-better-sidebar/pull/1011) @yanzhaohui1999）：右侧栏的面板体直接落在宿主 38px 页签条下面，而文件树的搜索头还在用底部工作台的度量（6px 内边距 + 1px `border-l1`），它的下边线落在 y=79、会话页签条的分隔线在 y=76（DSH 0.2.2-rc.5），接缝处因此错开 3px，粗细与色阶也不一致。现在改用宿主 `ui-sidebar-files` 面板自己那套头：38px border-box + 0.5px `border-l3` 细线，下边线与会话页签条重合；底部工作台保留原来的宽内边距。

- 🎛 **Changes 的「Git / 本轮文件」切换恢复会话页的下划线 Tabs**（[#1235](https://github.com/omdsh-dev/DSH-better-sidebar/issues/1235)）：#1101 为摆脱宿主私有哈希类名（#1098）改用公开的 `SegmentedControl`，视觉随之退回灰底胶囊——与会话页页头的下划线 Tabs 不是一套，#939 的结论等于丢了。现在这条切换由插件自己的样式表绘制：13px/500、未选中三级文字、选中态品牌色 + 2px 下划线压在页头分隔线上、24px 间距（#939 的审阅结论），ARIA 关联与左右方向键 / Home / End 漫游焦点照旧；不引用任何宿主私有类名，宿主改版不再影响它。
  - 🧪 测试：`tests/changes-tab.spec.tsx` 断言页签条是插件自己的 `lensTabs/lensTab`、下划线由 `changes.module.css` 的主题 Token 画出，并保留键盘 / 持久化 / 刷新用例。

- 🖥 **右侧栏全屏时底部工作台自动收起**（贡献者 PR [#1233](https://github.com/omdsh-dev/DSH-better-sidebar/pull/1233) @WinterXMQ）：宿主把右侧栏切到全屏后，面板铺满中心区，而底部工作台凭自身层级浮在它前面，既破坏全屏的整体感，也挡住面板里的操作。现在按宿主暴露的 `data-sidebar-right-panel="fullscreen"`（普通态为 `push`）用一条 `body:has(...)` 规则做视觉收起：滑出屏幕、隐藏、不接收指针事件。规则只改视觉、不碰 store 的 `bottomOpen`，退出全屏即自动失效，工作台连同原来的展开状态一起恢复。
  - 🧪 测试：`tests/panel-host-css.spec.ts` 断言收起规则存在（`translateY(102%)` / `pointer-events: none` / `visibility: hidden`）且规则里不出现 `bottomOpen`——纯 CSS 收起，不需要记忆与恢复逻辑。

- 🎛 **原生页签的图标与宿主标题的几何对齐**（贡献者 PR [#945](https://github.com/omdsh-dev/DSH-better-sidebar/pull/945) @hairyf）：页签 chip 里的图标此前按插件自己的 14px 尺寸加 6px 右外边距绘制，与宿主标题行自带的居中与 5px 间距叠在一起，图标偏小、偏左。现在图标取宿主页签条自己的 16px，居中与间距交给宿主标题行，并让内联 SVG 以块级显示，不再把基线空隙算进图标盒。
  - 🧪 测试：`tests/native-surface.spec.ts` 钉住 chip 图标为 16px；`tests/e2e/mount.e2e.ts` 在真实宿主里把 files / git 页签的图标宽高、图标与标题间距、垂直居中逐项与官方页签标题的实测几何比对（jsdom 看不出内联 SVG 的基线偏移）。

- 🎛 **任务图谱的视图切换控件改成方形**（贡献者 PR [#948](https://github.com/omdsh-dev/DSH-better-sidebar/pull/948) @hairyf）：图谱 / 树视图切换是一组分段控件，内部分段仍带圆角，在容器圆角里露出四个小尖角。现在内部分段改为直角、容器裁切溢出，分段与容器边缘齐平。
  - 🧪 测试：`tests/tasks-motion.spec.ts` 钉住 `.controls` 的 `overflow: hidden` 与两个分段按钮的 `border-radius: 0`。

- 🧷 **安装下限改由 `package.json#engines.dsh` 独立裁决（`>=0.2.2-rc.3 <0.3.0`）**：宿主预检先读该字段，字段存在时不再看 14 条 DSH peer，因此停在 0.2.1 及更早宿主的安装失败会被插件市场判成「先升级 DSH」，不再当作插件缺陷自动开 issue。0.2.2-rc.2 及更早的 0.2.2 宿主继续使用 v0.32.1。

- 🧩 **DSH master（0.2.2-rc.3 之后）删除 `connection.requestRejection` 后，`/sidebar/*` 不再全部裸 400**（[#1204](https://github.com/omdsh-dev/DSH-better-sidebar/issues/1204)）：HTTP/WS 准入改为先调用 `requestRejection`（rc.1–rc.3 行为不变），该方法缺席时改用官方替代 `admit` 并读同一个 `rejection` 字段；两者都没有时仍然直接抛错，不重建信任表。此前宿主删掉该方法后，每个请求在第一句就抛 `TypeError`，被宿主兜底成空 body 的 400，界面只剩 `HTTP 400`。
  - 🧪 测试：`tests/trusted-hosts.spec.ts` 新增「`requestRejection` 缺席时走 `admit`」三档（放行 / 401 / 403），并保留「两者都没有仍抛 TypeError」的既有断言。

- 💻 **侧边对话显示 PTC（run_code）工具调用树**：`run_code` 行收起时显示模型写的 description，展开后显示程序代码和最终结果；程序内通过 PTC 派发的 bash / read / grep / edit 等子调用缩进挂在它下方，根行收起也可见，并复用终端 / diff / read / search / web 结构卡片。运行中、失败、无 start 的 dispatch 都有对应显示；PTC 内成功 write/edit 的文件也进入可点击路径提及。`present` 仍保留顶层交付卡片，同时在子调用区留下一行。
  - 🧪 测试：`tests/sidechat-ptc-rows.spec.ts`（配对 / 运行态 / 失败 / 无 start / 嵌套 / 父行缺失 / 身份复用）、`tests/sidechat-ptc-subcalls.spec.tsx`（description 摘要、代码体、缩进与卡片、根行收起仍可见）、`tests/sidechat-mention-sources.spec.tsx`（PTC mutation 进入提及、read 不进入）。

- 🧩 **局域网明文 HTTP 下侧边对话与底部终端页签恢复正常**（[#1166](https://github.com/omdsh-dev/DSH-better-sidebar/issues/1166)）：浏览器只在**安全上下文**（https 或 localhost）暴露 `crypto.randomUUID`；用 `http://<局域网 IP>:<端口>` 打开 GUI 时它是 `undefined`，而新开侧边对话页签、新开底部终端都直接调用它——异常发生在宿主创建页签的过程中，界面只剩一个空面板。现在这三处改为一个内部 `freshId()`：有 `randomUUID` 就用它，否则用 `crypto.getRandomValues`（不受安全上下文限制）取 64 位随机数 + 毫秒时间戳兜底，id 仍然唯一。
  - 🧪 测试：`tests/builtins.spec.ts` 在删掉 `crypto.randomUUID` 的全局环境下驱动真实 `createTab` 工厂，断言侧边对话与终端各自产出非空且互不相同的 id。

- ⚙️ **开始页「调整顺序」里关掉的卡片能重新打开了**（[#1212](https://github.com/omdsh-dev/DSH-better-sidebar/issues/1212)）：宿主设置路由对嵌套普通对象做**深合并**，所以「把 key 删掉」表达不了「显示」——存下来的 `true` 会存活下来，开关自己弹回关。现在两处写入（开始页弹窗与设置页）都改为发送**该 key 的显式布尔值** `{ guideHidden: { <key>: false } }`；读取侧一律按 `=== true` 判断，所以存下来的 `false` 天然表示显示，不需要额外的形状归一。
  - 🧪 测试：`tests/native-guide.spec.tsx` 驱动真实 `NativeGuide` 走「更多 → 调整顺序 → 重新打开卡片」，断言线上参数确实是 `{ guideHidden: { a: false } }`。

- ⏱️ **设置读得慢时，侧边卡片的开关不再被永久忽略**（[#1159](https://github.com/omdsh-dev/DSH-better-sidebar/issues/1159)）：启动时用「2 秒首绘预算」抢设置文档，超时就按默认值挂载。但抢输的那次读取结果被直接丢弃，而 `settings/document-updated` 只在文档**变更**时触发、不会为一次迟到的读触发——于是 `tabsEnabled: { <id>: false }` 整个会话都没被看见，被禁用的第三方页签一直留在「+ / 更多工具」里，直到用户在设置里开一次再关一次。现在超时后仍会接住**同一次读取**的迟到结果并应用（带 generation 守卫，避免覆盖更新的设置更新；dispose 后不再触碰 store）。首绘预算与「先按默认值挂载」的行为都不变。
  - 🧪 测试：`tests/prefs.spec.ts` 新增「启动决策超时」两例：迟到结果只回调一次并带上禁用项与 suspended 标记；准时返回时迟到回调永不执行。

- 🐧 **WSL 工作区里 Git 页签不再恒显示「加载失败」**（贡献者 PR [#1206](https://github.com/omdsh-dev/DSH-better-sidebar/pull/1206) @llwinty）：`git rev-parse --show-toplevel` 是在发行版**内部**跑的，因此返回发行版里的 POSIX 路径（`/home/...`）；而后续每条 git 命令都靠 UNC 拼写（`\\wsl.localhost\<发行版>\...`）反推发行版，于是拿到这个 POSIX 根的每条命令都掉回 Windows 侧 git，以 `cannot change to '/home/...'` 失败，整页没有任何分支/分组/提交框。现在发现到的根（以及 worktree 清单里的每个 linked checkout）会按发现它的 cwd 重新拼回同一 share 的 UNC 拼写。贡献者已在本机 Windows + 真实 WSL 仓库上做过修复前后 A/B，并把修复后的 `lib/index.js` 换进已安装包做过端到端验证。
  - 🧪 测试：`tests/git-spawn.spec.ts` 覆盖根的重新拼写、linked checkout、非 WSL 路径不受影响，以及后续命令确实经 `wsl.exe` 执行。

- 🔍 **宿主接管页头时也有「查找」入口了**（[#1214](https://github.com/omdsh-dev/DSH-better-sidebar/issues/1214)）：v0.32.1 给编辑器自带工具条加的查找按钮，在侧栏真实的合并式页头（`EditorHost` 以 `toolbar: 'host'` 接管）下整行不渲染，markdown / html / jsonl 预览态更是没有任何查找入口，只剩可能被第三方插件全局截获的 Cmd/Ctrl+F。现在内置编辑器把查找命令注册给宿主页头：文件可编辑时页头显示查找按钮，点击与自带工具条按钮走同一套逻辑——预览态先切到编辑，再打开 CodeMirror 的查找面板（含替换行）。没有查找面的 viewer 不注册该命令，页头也就不显示按钮。
  - 🧪 测试：`tests/editor-host.spec.tsx` 用真实 `TextEditor` 走「页头查找按钮 → 搜索面板打开 + markdown 预览切编辑」；`tests/editor-find.spec.tsx` 增加 host 模式命令测试。

- 🪲 **单行几百 KB 的压缩文件不再在点「编辑」时卡死渲染进程**（[#1165](https://github.com/omdsh-dev/DSH-better-sidebar/issues/1165)）：327 KB 的压缩 HTML（整份文件只有一行）能通过 5 MB 的字节上限，但 CodeMirror 按行虚拟化——一行几百 KB 会在首帧一次性解析、着色、排版，渲染进程直接卡死，只能重启。现在 `fs.read` 在宿主侧对已解码文档的**前 64 K 字符（65,536）**做一次有界探测：任一行达到 20,000 字符就以 `{ kind: 'too-large', reason: 'line' }` 拒绝文档，客户端从不扫描字节，也不会为它创建任何 CodeMirror 状态。它走既有的只读分页预览，提示改为「文件含超长单行（大小）」，不再假装是「文件过大」，下载出口照旧。字节上限（5 MiB）与分页逻辑都不变。
  - 🧪 测试：`tests/editor-limits.spec.ts`（单行超限 / 正常多行 / 临界值 / CRLF / 有界探测）、`tests/editor-large-file.spec.tsx`（长单行提示 + 无编辑器）、`tests/editor-load.spec.ts` 与 `tests/editor-host.spec.tsx`（`reason` 沿线透传）。

- 🎯 **侧边对话「回到最新」胶囊不再塌成细条、端部恢复正圆**（[#1208](https://github.com/omdsh-dev/DSH-better-sidebar/issues/1208)）：胶囊所在的 `.sidechatToLatestSlot` 是 `height: 0` 的绝对定位 flex 槽位（抄宿主 `ui-chat` 的 `.toBottomSlot` 配方），但子项没有尺寸约束——默认 `align-items: stretch` 会在零高容器里把它拉到 0 高，内容高度被丢掉，只剩 `padding + border` 的 10px，文字于是溢出到胶囊外。宿主自己的 `.toBottom` 靠显式 `34px` 高度绕开了同一个坑，这里改用 `align-items: flex-end` + `flex: none` 让胶囊保持自身内容高度（30px）。同时补上 `corner-shape: round`：宿主 `corner-shape.css` 对 `*` 施加 `superellipse(1.5)`，会把 `border-radius: 999px` 的胶囊端部削平，宿主的全圆元素都成对声明退出该效果，本插件此前漏了这条。该按钮在 v0.31.0 引入，v0.31.0–v0.32.1 均受影响。
  - 🧪 真实宿主 + Chromium 挂载冒烟确认侧边对话渲染无回归；修复前后在 Chrome 157 用宿主真实 token 样式表做过 A/B 对照（高度 10px→30px、文字溢出 true→false、`corner-shape` 恢复 `superellipse(1)`）。

- 🌿 **多仓库工作区的仓库切换器改成响应式**（贡献者 PR [#1130](https://github.com/omdsh-dev/DSH-better-sidebar/pull/1130) @iasiv5）：容器工作区发现多个仓库时，「更改」上方一行在宽度足够时横排仓库胶囊，放不下时自动改为「仓库 ▾」下拉；两种形态共用位置消歧标签（深层仓库显示 `名 (相对父路径)`，如 `knowhow (ob-harness/contexts)`），当前根始终可见，服务端回退根以禁用项如实显示实际根而不是冒充候选。单仓库工作区不显示；「更多操作 → 仓库」保留为兜底；切换仍走既有 `chooseRepo`，读数、写操作与提交图继续钉在选中的根上。
  - 🧪 测试：`tests/git-repo-labels.spec.ts`（32 例：POSIX / Windows / UNC / 扩展路径、同名消歧、顺序与输入不变）与 `tests/git-repo-switcher.spec.tsx`（宽时胶囊、窄时下拉、标签与回退禁用项、单仓不显示）。

- 💬 **侧边对话页面模式可配置**（贡献者 PR [#1115](https://github.com/omdsh-dev/DSH-better-sidebar/pull/1115) @pennxiang）：默认仍是「共用一页」——再次打开聚焦同一个页签，并回到本会话最近的侧边对话；在「设置 → 侧边卡片 → 侧边对话」的齿轮里可切换「每个对话独立页」。独立模式下每个线程一个原生 occurrence，按 `(sessionId, contentId)` 精确恢复，跨原生栏与底部工作台按 threadId 去重；关闭原生页签会归档并释放该线程，创建过程中关闭页签不会留下孤儿线程。切换模式只影响之后的新打开，已开页签保持原样。
  - 🧪 测试：`tests/sidechat-native-multiple.spec.ts`（独立页双开、精确恢复、跨载体去重、关闭/并发/存储边界、模式翻转重注册）、`tests/sidechat-view.spec.tsx`（共用页回退 + 独立页创建/归档）、`tests/builtins.spec.ts`（动态谓词默认 false）、`tests/sidechat-submit-key-pref.spec.tsx`（两个设置行并存）；真实宿主 Chromium 覆盖共用页重复打开与独立页三线程刷新恢复。

- 🔗 **聊天里的完整绝对 Markdown 路径可点击**（贡献者 PR [#882](https://github.com/omdsh-dev/DSH-better-sidebar/pull/882) @wang-kaopu）：每轮最后一条助手消息里，完整的绝对 `.md` / `.markdown` 内联代码路径可点击，并按当前会话的文件地址在原生侧栏打开；路径不存在时显示宿主文件读取错误。宿主已有的文件提及优先；`chatFileMentions.forClosing` 的第三个参数 `getFileTriggerProps` 原样转发，原有文件提及右键菜单与点击行为不变；卸载后旧链接不再打开新文件。
  - 🧪 测试：`tests/chat-mentions.spec.tsx`（POSIX / Windows / UNC 路径判定、stock 优先、三参转发、服务晚到/释放/后装包装、MarkdownText 只认领可点击路径）。

- 📦 **发布包只安装运行时真正需要的依赖**（[#1191](https://github.com/omdsh-dev/DSH-better-sidebar/issues/1191)）：`dependencies` 只保留 host 半真正 import 的 `ws` / `yaml`；已经打进 `lib/client*.js` 的 CodeMirror、mermaid、xterm、react-icons、dompurify、clsx、rxjs 等移入 `devDependencies`。安装不再多拉约 240 MB / 1.26 万个文件，插件实际运行时仍只有插件本体加 `ws` / `yaml`。`src` 与 `./src/*` 导出**保留**，不做破坏性删除。
  - 🧪 守护：`tests/market-manifest.spec.ts` 同时校验仓库清单与 `pnpm pack` 后的发布清单，dependencies 必须恰好是 `ws` / `yaml`，且 `src` 仍在 `files` 里。

- 🧩 **「添加页签插件」弹窗的推荐目录新增 9 个条目**：页签插件目录收录 Session Sources、dsh-artifacts、dsh-conductor、dsh-mail、dsh-phone、dsh-voice、dsh-pr-inbox、dsh-zotero-workspace（22 → 30 条），文件预览插件目录收录 dsh-bioviewer（5 → 6 条）；同时把 dsh-memory-delta 的钉版抬到 v1.3.4、修正 dsh-dev-git-graph 的仓库地址（已改名为 kp-z/dsh-plugins），并从这些安装命令里去掉了多余的 better-sidebar 前置依赖。
  - 🧪 守护：`tests/plugin-list.spec.ts`。

### v0.32.1

- 🧩 **适配 DSH 0.2.2-rc.2**：插件基线抬到 0.2.2 线的最新 RC，同时跟上这一版宿主的客户端契约与团队服务。
  - **右键菜单与「打开方式」子菜单交给宿主定位**：DSH 0.2.2-rc.2 把菜单改为 CSS 锚点定位、子菜单改为独立浮层，插件改用新的 `anchorPoint`；原先自己改写子菜单左右/上下翻转的 workaround 已删除，不再与宿主的新放置逻辑打架。
  - **团队任务板写入迁移到内置 Agent Team 服务**：实验包升级为 base composition 里的 `@deepseek-ai/dsh-agent-team`，按会话开启；插件用 `isEnabled` 判断 Team 模式，任务读取仍走 `agentTeam` 投影与子代理名册。
  - **依赖与安装脚本同步**：14 条 DSH peer 下限改为 `^0.2.2-rc.2`，dev 钉版同步并把新增的 `dsh-error` 传递 peer 提升进开发依赖；Cordis 4.1.0 / include 1.1.0。
  - **支持线**：DSH 0.2.2-rc.2+ 使用本版本；仍停在 **0.2.2-rc.1** 的宿主请固定 **v0.32.0**。
  - 🖼 **插件页有了图文详情**：DSH 的插件页现在展示右侧栏总览图与「每个会话独立」示意图，并用编号说明文件、编辑器、文件变动、任务与侧边对话；`locale/*.json` 的 `meta.detail` 指向 `detail/DETAIL*.md`，SVG 随 npm 包发布。
  - 🧪 测试：宿主菜单子卡改为 portal 后，打开方式/子菜单用例改按子卡标记定位；团队写路由单测改为 `isEnabled` 三条分支；基线/peer 守护同步；新增 `tests/plugin-detail.spec.ts` 与 tarball 详情资源断言；真实 0.2.2-rc.2 宿主 + Chromium 的挂载冒烟见适配记录。

### v0.32.0

- 🧭 **开始页由插件接管，支持两列自适应、可配置行数和「更多」收纳**：右侧栏展开时不再用宿主自带的单列卡片页。宽屏（≥520px）每行两张、窄屏一张；默认最多 6 行（可在设置或「调整顺序」弹窗中改为 ≥1 行），超出容量的入口收进「更多」卡片，菜单行统一为图标 + 标题，可直接打开，也可打开「调整顺序」。开始页内容默认垂直居中，可切换为靠上；设置中新增「接管开始页」开关（默认开），关闭后恢复宿主自带开始页。开始页卡片点击后用新页面替换指南页，和宿主原行为一致。
  - 🧪 测试：`tests/guide-layout.spec.ts`（排序 / 隐藏 / 列数与容量 / More 占格 / 最小容量）、`tests/native-guide.spec.tsx`（卡片、More、终端 Shell 菜单、catalog 订阅、chain 注册与释放）。
  - 卡片副标题固定为一行，宽度不足时以省略号截断，长描述不再把卡片撑成两行；「更多」菜单的图标放在固定 14px 盒子里并垂直居中，不再比文字高 2px。
- 🗂 **设置里的「开始页」清单接管所有已注册到官方侧边栏的入口**：本插件、宿主终端和第三方 tab 都按 `providerId::entryId` 列出，默认显示；本插件自己的 tab 使用与「侧边栏内容」功能卡片相同的 `tabsEnabled` 功能开关（关闭即禁用并移出开始页，清单行保留以便重新打开）；宿主/第三方入口的开关只控制开始页显示，不注销 tab 类型，也不影响快捷键、资源打开或已打开页签。支持上移/下移和恢复默认顺序，排序持久化。
  - 🧪 测试：`tests/side-card-section.spec.tsx`（原生入口清单、默认开启、顺序与隐藏状态）、`tests/prefs.spec.ts`（行数 / 顺序 / 可见性校验）。
- 🖥 **终端卡片保留原生 Shell 菜单**：开始页的终端卡片右侧有「…」，菜单通过宿主 `webTerminals.launchShells` 读取 Shell 列表，选择后写入宿主偏好并以该 Shell 打开终端；宿主没有这些能力时卡片退化为普通入口。修复 `launchShells` / `selectShell` 丢失 `this` 导致「Shell 加载失败：Cannot read properties of undefined (reading 'remote')」的问题，并加回归测试。其他第三方自定义开始页卡片组件无法在 chain 接管页中复用，会显示为通用卡片（原因见 `docs/host-contracts.md` §9）。
- 🧩 **「更多」保留宿主的浏览/创建插件动作**：开始页的「更多」卡片现在常驻（不再只在溢出时出现），菜单按图标 + 标题列出溢出入口，并恢复宿主原生的「浏览更多插件」与「创建你的插件」（走 `pluginNavigation.openList()` 与 `uiWorkspace.startSession(..., { agentPreset: 'cordis', whenDraftExists: 'append' })`）；服务缺失时对应行自动隐藏。
- 🎛 **统一开始页开关**：调整顺序与开始页清单里，Better Sidebar 自己的 tab 使用和「侧边栏内容」卡片相同的功能开关（`tabsEnabled`），关闭即禁用并从开始页移除，清单行保留并可重新打开；宿主/第三方 tab 仍使用「在开始页显示」开关。同时修复开关关闭后无法再点开的问题：受控 checkbox 的异步写回会被原生 toggle 抢先重置，现改为由 label/input 的点击显式驱动、从 prop 推导下一状态。
- 🧪 挂载冒烟新增真实宿主断言：开始页由插件接管（`data-dsh-guide-grid`）、列数跟随面板宽度、终端卡片提供 Shell 菜单；现有 guide 选择器与条目断言保持不变。
- 📇 插件在 DSH 插件列表里的描述现在会提示侧边栏配置入口：左下角「设置 → 侧边卡片」。`package.json` / `dsh.plugin.json` / `locale/*.json` 同步，并继续使用已有的 36×36 渐变 SVG 图标。

- ⚡ **超大单行文件的 diff 不再把界面卡死**：共用高亮器 `scanLine` 原先对每个字符都执行 `exec(line.slice(i))`，会一直向后找到下一个空白才停——压缩成单行的 JSON/JS 上就是 O(n²)（实测 618 KB 单行 1.9 s，2 MB 约 20 s），点开差异时主线程长任务直接表现为「加载中」假死。现在改为单字符空白判定，整行只线性扫描一次（2.6 MB 实测 57 ms）；同时超过 20 K 字符的行在差异面板只渲染有界纯文本预览（折叠 2 K / 展开 20 K），不再生成多 MB 的文本节点与 `title`。普通长短行行为不变；完整内容仍可在内容页或源文件查看。
  - 🧪 测试：`tests/changes-ops.spec.ts`（1 MB minified 行线性扫描且 token 覆盖全行、长行仍推进块注释状态）、`tests/diff-fold-expand.spec.tsx`（超预算行折叠/展开均有界、500 字符行仍完整渲染）。

### v0.31.1

- 🔗 **Markdown 里的 `file://` 图片地址也能显示了**：`file:` 不交给渲染器或 DOMPurify（前者会拒绝、后者会剥掉 src），而是先还原成绝对本地路径，再走与相对图片相同的会话媒体路由。支持 POSIX 路径、Windows 盘符（`file:///C:/...`，含百分号编码）、`localhost` 与 UNC（`file://server/share/...`）；原始 HTML 的 `<img src="file:///...">` 同样在消毒前完成映射。与 VSCode Markdown 预览的 webview 资源映射同一思路。
  - 🧪 测试：`tests/markdown-images.spec.ts`、`tests/markdown-html-render.spec.tsx`、`test:mount` 的 `file://` 图片断言。

### v0.31.0

- 🖼 **Markdown 语法里的 `data:image` 图片能显示了**：预览的图片词表此前只放行本地路径，`data:` 一律退回 alt 文本；现在 `data:image/*` 原样交给宿主渲染器（其白名单本就接受 `data:`），`data:text/html` 等仍拒绝。相对/绝对本地图片在桌面壳下的 page-base 修复（#1043）同批进入本版，0.30.1 用户升级后本地图片不再只剩斜体 alt。
  - 🧪 测试：`tests/markdown-images.spec.ts`、`tests/markdown-html-render.spec.tsx`、`tests/html-preview-inline.spec.ts`。
- 🪟 **桌面壳里开启沙箱的 HTML 预览不再空白（403）**：壳只给 origin 为 `dsh-app://app` 的子帧注入转发标记，沙箱 iframe 是不透明源，主文档导航直接被壳拒绝。现在顶层可信帧取回 HTML 与同源静态资源，内联成自包含文档后交给 sandboxed `blob:` iframe；相对 CSS/JS/图片/字体正常，iframe 仍无 `allow-same-origin`，浏览器与“关闭沙箱”路径不变。嵌套 iframe / Worker / 脚本运行时相对请求仍受壳限制。
  - 🧪 测试：`tests/html-preview-frame.spec.tsx`、`tests/html-preview-inline.spec.ts`、`tests/sandbox-views.spec.tsx`、`test:mount` 的本地图片断言。

- 🐞 **GBK 文件里的欧元符号不再被写成 ICU 拒绝的单字节 `0x80`**：改用标准两字节 `0xA2E3`，修复 Node 24.21 / ICU 78 下保存后重开变乱码；新增字面量测试钉住编码与回读。

- 🧵 **fork 块改成默认折叠的原生 disclosure：折叠时只剩那条「分支前的主会话」分割线，展开才看到继承的问答**：`data-sidechat-fork-point` 现在是受控的 `<details>`（默认 closed），`<summary>` 就是开头那条分割线（`sideChatForkDivider` 文案 + 展开 chevron，不含任何继承正文），body 展开后仍是原顺序「提问 → 回答 → 结尾分割线」，没有回答时只有提问与结尾线；折叠/展开不改变转录行数，块内除 summary 外没有任何 `button` / `a`。
  - 🧪 测试：`tests/sidechat-fork-point.spec.tsx`（默认 closed 且位于首行之上、summary 只有分割线文案与 chevron、展开顺序、无回答时不出 assistant 块、行数不变、块内无 button/a）。
- 📝 **草稿属于线程，不再属于「这一次绑定」——切走再切回，写了一半的问题和截图都还在**：上游的 `useSidechatDraft(childId)` 在卸载时丢掉文字并 `revoke` 每张预览，读者换去别的线程再回来就两手空空。现在卸载时按 `childId` 把草稿存进模块级缓存，重新挂载同一个线程原样取回（同一个 `File`、同一个 preview URL，不重新 mint）；缓存上限 **8 个线程**、按最近保存顺序 LRU 淘汰，被淘汰那份的每张 preview 逐个 `URL.revokeObjectURL`；`childId === undefined` 不保存；`accept()`（发送成功）之后该线程不再留持久化副本，发送还没落地时切走也不保存（免得已经发出去的文字复活再发一次）；`remove(id)` 仍只 revoke 那一张，缓存副本里也不会留已 revoke 的 URL。
  - 🧪 测试：`tests/sidechat-draft-persistence.spec.tsx`（往返恢复同一 id / `File` / preview、重复挂载不重 mint、两个线程互不串、未绑定不持久化、LRU 上限与淘汰 revoke、accept 后重挂为空、remove 只 revoke 一张）。
- 🧭 **侧边对话的子会话按父会话的 workspace 路径 attach，工具仍在读者当前目录里运行**：宿主的 workspace attach 要求子会话 **header 的 cwd 严格等于 workspace 路径**（`packages/workspace/workspace/src/entity.ts`），而 `sidechat.start` 此前用同一个 `parentCwd`（取 `workingDirectory.get()`，即实时工作目录）同时喂 `meta.cwd` 与种子里的 `working-directory/change` 戳——读者在主会话里 `cd` 到 workspace 之外后再新建侧边对话，子会话 header cwd 就成了那个外部路径，fork 直接失败（`session/workspace-attach-failed … its cwd resolves to '…'`）。现在两个问题各用各的答案：`meta.cwd` 取**父会话的 header cwd**（workspace 路径，供 attach），种子末尾的 `working-directory/change` 戳仍取**实时 cwd**（工具真正运行的位置）；父会话没有 header cwd 时两者都回落实时 cwd，组合里没有 `workingDirectory` 服务时两者都用 header cwd，两者都没有时不发明 cwd。`directorySeed` 的生成条件不变。
  - 🧪 测试：`tests/sidechat-start-workspace-cwd.spec.ts`（attach 用 header cwd 且绝不等于实时 cwd、戳仍是实时 cwd、无 header cwd 回落、两者相同时一致、无服务时用 header cwd、两者都缺不发明 cwd）与 `tests/sidechat-routes.spec.ts`（两处断言翻转为 header cwd）。
- ⏱ **建线程的超时不再写死 15 秒，改成可按部署配置，默认 120 秒**：新建侧边对话要把父会话整段日志拷进种子，父会话一大（生产里有十几 MB 压缩日志的会话）15 秒根本不够，于是被 `AbortSignal.timeout` 直接 abort，用户看到的是 `thread creation failed: The operation was aborted due to timeout`——一个读起来像模型故障的报错。现在这个预算属于部署：插件配置新增 `createTimeoutMs`（整数，5000–600000 毫秒，默认 120000，越界或小数按配置错误拒绝而不是静默截断），`sidechat.start` 从解析后的配置取值；失败仍包成 `thread creation failed: …` + 500。
  - 🧪 测试：`tests/sidechat-create-timeout-config.spec.ts`（默认 120000、显式值原样透传、schema 填默认并接受上下边界、越界/小数被拒、路由按配置构造取消信号且不再出现 15000、未传配置时回落默认、create 拒绝仍包成 500）。
- 🧷 **从侧栏打开的历史会话里也能新建侧边对话了**：`sidechat.start` 只在 LIVE 注册表里找父会话的 agent，于是「重启后还没跑过回合」的冷存储会话被直接判成 `409 parent session "…" is not running`——而「不在 live 表里」并不等于「没在运行」：宿主本来就能把它 resume 起来。现在 live 表未命中时再用结构探针问一次 `ctx.get('sessionController').resolveAgent(sessionId)`，只有真的拿到 `{ agent }` 才采用；服务缺失、resume 抛错、或宿主回 `{ error }`（Session 域失败）时保持原来的 409 与原文案；父会话本来就 live 时**绝不**触发 resume。
  - 🧪 测试：`tests/sidechat-start-cold-parent.spec.ts`（冷父会话经宿主 resume 后正常建线程且子会话绑定父 id；live 父会话零 resume；无服务/抛错/`{ error }` 三种失败都保持 409 原文案且不创建线程）。
- 🎨 **上一批记下的三处「欠账」令牌也换成了宿主真实的拼写，此前根本没画出来的颜色、边框与字号回来了**：`--dsw-alias-danger` / `--dsw-alias-bg-l2` / `--dsw-font-xs-regular-13` 在宿主 `ui-theme` 里零定义，引用它们的 11 条声明在 computed-value 阶段整条失效——侧边对话的错误横幅文案与失败行的文案/边框、侧栏页签与条目上的未读红点、终端面板的状态栏与错误块背景、以及 changes 面板的 markdown 正文与图谱说明的字体简写，全部没有画出来（或退回浏览器默认）。现在换成宿主真实定义的 `--dsw-alias-state-error-primary` / `--dsw-alias-bg-layer-2` / `--dsw-font-xs-13`（在宿主 `packages/client/ui-theme/src/styles/` 里逐个核实存在）。只改令牌名：那些规则里的其它属性、选择器与格式逐条不动。守卫的欠账名单随之清空，并把这三个旧拼写钉成「再写回来立即变红」的回归项；排版契约同步记录唯一一处跟着变的 paint 值。
  - 🧪 测试：`tests/css-host-tokens.spec.ts`（欠账名单为空、三个旧名字作为回归项钉住、全部 `var(--dsw-…)` 引用无未解析）与 `tests/sidechat-typography-contract.spec.tsx`（错误横幅与失败行改走 `--dsw-alias-state-error-primary`，其余 12 条规则的排版快照不变）。
- 🧱 **侧边栏那些「一直没画出来」的边框回来了，并加了一条静态守卫**：CSS 变量在 computed-value 阶段解析，名字不存在会让**整条声明**失效——没有报错、没有提示。插件里有 6 处引用了宿主根本没定义的 `--dsw-alias-hairline`（模型按钮、可折叠行的引导竖线、相邻代码块之间的分隔线、composer 的兜底边框、以及 fork 横幅的卡片边与内部分隔），于是这些边线全部是空的。现在按视觉轻重换成宿主真实定义的 `--dsw-alias-border-l1` / `-l2`（composer 保留 `-l2-darkmode-thin`，只换兜底）。另加 `tests/css-host-tokens.spec.ts`：扫描 `src/client/**/*.css` 里所有 `var(--dsw-…)`，不带兜底的引用必须命中宿主令牌快照或插件自己声明的名字；已有的三处同类欠账（`--dsw-alias-danger` / `--dsw-alias-bg-l2` / `--dsw-font-xs-regular-13`）逐条列在测试里并标注应替换的宿主令牌，任一欠账被修好而未从名单移除也会红（名单只准变短）。
  - 🧪 测试：`tests/css-host-tokens.spec.ts`（先自检扫描面，再断言无未解析引用、欠账名单无过期条目；把任一修复改回 `--dsw-alias-hairline` 立即变红）。

- 🗂 **侧边对话跟随主会话的「工作细节」设置**：主会话把一轮的思考与工具行收进一个可展开的「工作细节」控制行，侧边对话却完全不读这个偏好——同一段对话在右侧面板里永远是一堵过程行，读者把设置调成「精简」也毫无变化。现在侧边对话从宿主的公开设置服务（`ctx.get('configForms')` → `ui-chat`，结构性探针，不进 inject）读 `transcriptView` 与 `collapseTiming`，并按宿主同一套规则归一（`normal` / `expanded` → `detailed`；服务缺失、表单尚未 ready 或值不可用时保持客户端默认——Web 为 `detailed`、桌面壳为 `standard`）。`compact` / `standard` / `detailed` 下，**每一轮已结算的过程行**（思考 / 工具）收进一个 `<details data-sidechat-turn-fold>`（默认收起，行上按主会话的轮次文案显示，行仍在 DOM 里）；**未结算的轮次**有同一控制行但保持展开；`verbose` 完全不折叠。提问与回答永远不进折叠。`collapseTiming` 为 `next-input` 时最新一轮保持展开、`completion`（默认）时照常收起；`standard` / `detailed` 还会把运行中的工具名/命令或思考首行写到该控制行的 tooltip 上，`compact` 只留通用文案。设置变更实时生效（订阅推送即重渲染，无需重挂载）。
  - 🧪 测试：`tests/sidechat-work-details-mode.spec.tsx`（三种折叠模式各一控制行且默认收起、过程行仍在 DOM、提问/回答不在折叠内、`next-input` 保留最新一轮、`verbose` 不折叠、未结算轮次不隐藏、运行行在 `compact` 无细节而 `standard`/`detailed` 有、订阅推送实时跟随、无服务/未 ready/legacy 值都落到正确默认）。

- 🧭 **压缩与重试现在有交代，压缩检查点也不再冒充用户消息或「已注入上下文」**：压缩的检查点是一条 `surfaceOp: replace` 的 `user/message`，而 user 分支此前没有 replacement 判定，于是它按 `source.kind` 被 `isContextInjectionMessage` 收成「已注入上下文」行——历史被压缩的那一刻，转录却宣称「有上下文被注入」，展开后满屏是被替换掉的旧对话摘要。现在 **replacement 判定前置到注入判定之前**：replacement `user/message` 既不是 user 行也不是注入行。只有 checkpoint（`source.kind === 'compact-checkpoint'`）落地才出**一行** `compaction`（seq 取 checkpoint 自己的 seq，带 summary 与 shadowed 项数 / Token 数；summary 收在 `<details>` 里，行上只有标签与计数）；`compaction/start|summary|end` 单独不出行；summary 不在窗口内也仍有一行、不空白。重试按 `retryId` 折叠成一行：`llm/retry` 更新该行、`llm/retry-started` 只把状态改成 `started` 不再加行，行 seq 保持链上首个事件（读作「已重试 N 次」+ provider 的失败原因）；无 `retryId` 不出行，`mode: 'always'` 不编造上限。4 个新文案进全部 21 份词典。
  - 🧪 测试：`tests/sidechat-compaction-retry-rows.spec.tsx`（整笔事务恰好一行且落在 checkpoint、无 checkpoint 不出行、summary 缺失仍有一行、摘要只由 compaction 行承载且不成为可见行、计数按词典渲染；重试折叠成一行、`retry-started` 不加行、`always` 无上限、无 `retryId` 不出行、行上显示「已重试 N 次」与失败原因）。

- 🖼 **侧边对话里的图片与文件内容块都能看到了**：转录映射原先只保留 `text` 块，于是读者附上的截图、工具产出的图片、以及交给模型的文档在这里全部消失——转录等于宣称这段对话是纯文本。现在 user / assistant / tool-result 三处来源的 `image` 块都出缩略图，字节**只**走 `ctx.get('remote').session.attachment({ sessionId, attachmentId })`（`sessionId` 取线程自己的 id——侧线程不是客户端保留的会话，宿主 `uiConversation.imageUrl` 那条路对它无效），base64 → `Blob`（type 取该媒体的 mediaType）→ `URL.createObjectURL`，卸载时 revoke；同一个 attachmentId **只请求一次**，多个块共享一个请求与一个对象 URL。`file` 块渲染宿主同款芯片（名称 + 文件大小），**零 RPC**。读取被拒 / 抛错 / 组合里没有 remote 时渲染 `sideChatAttachmentImageFailed` 占位而不是坏图；畸形块（缺 `attachmentId` 或 `name`）整块跳过，不请求也不崩。两个文案进全部 21 份词典。
  - 🧪 测试：`tests/sidechat-attachment-blocks.spec.tsx`（三处来源都出缩略图、同一附件只请求一次且共享一个 URL、绝不经过 `uiConversation`、三种失败都出占位且不产生 `<img>`、文件块零 RPC 且大小走宿主格式化、畸形块跳过、卸载时 revoke 全部对象 URL）。

- 🔧 **折叠的工具行不再拿原始参数 JSON 当摘要**：`toolArgsSummary` 只认 `command` / `file_path` / `path` / `pattern` / `query` / `url` / `prompt` 这几个键，认不出就回退**整段原始 JSON**——于是 `{"custom":"v"}` 这种不认识形状的工具行，折叠状态显示的是转义引号而不是任何可读信息。现在没有识别键时取**第一个字符串字段**（或第一个数组字段的元素，按对象自身顺序），三者都没有（全是数字/布尔/嵌套对象）就返回空摘要而不是 JSON；「有识别键但值为空白」与「参数根本不是对象（不可解析 / 裸数组）」仍按原样显示原始文本——前者是工具自己的词汇，后者除了原文没有别的可读内容。
  - 🧪 测试：`tests/sidechat-transcript.spec.ts`（`{"custom":"v"}` → `v`、无字符串/数组字段时摘要不含 `{` 与 `"`）。
- 🔎 **grep / glob / web_search / web_fetch 的结果现在画成宿主的结构化卡片**：只有 bash / edit / write / read / present 有卡片，其余工具（含使用频率仅次于 bash 的这几个）落到原始参数 JSON 加原始输出。宿主本身也不解析那段文本：它读 `tool/result` 的 `meta` 再画真正的卡片，形状不够精确就退回通用行。现在侧边对话镜像了这套收窄——`grep` 的 `matches` / `glob` 的 `paths` 走宿主 `SearchBlock`（`data-search`），`web_search` 的 `search` / `web_fetch` 的 `fetch` 走宿主 `WebBlock`（`data-web`）；`meta` 缺失、`shape` 不对、字段缺失或类型不符、以及**失败的结果**，全部保持原有带标签的两段行（参数 / 结果），既不会空白也不会出现半张卡。卡片的 chrome 全部取词典：复制按钮复用 `copy` / `copied`，计数摘要用函数型文案（`{shown}` / `{total}` / `{files}`），8 个新 key 进全部 21 份词典。
  - 🧪 测试：`tests/sidechat-search-web-cards.spec.tsx`（四种形状各一张卡且内容正确、八种不合格 meta 全部回退带标签两段行、失败结果永不出卡、复制按钮取词典文案）。
- 🖼 **侧边对话里的图片可以放大看原图，和主对话一样**：宿主只在外层 `MarkdownDelegateProvider` 提供了 `fileImages` 时，才把 `<img>` 包进预览按钮并在点击时挂载 `ImageLightbox`——主对话一直提供，侧边对话只给了 `openFile`，于是同一张截图在主栏能放大、在这里点不动。现在转录的 provider 补上 `fileImages`（`resolve` 故意恒返回 `undefined`：本地图片已由渲染前的 media URL 改写处理，而「解析不出 URL」正是让 `[截图](a.png)` 这类图片链接不长出 hover 预览卡的条件）。远程图片外层多出宿主预览按钮（无障碍名取 `sideChatImageOpen`），点击打开 `ImageLightbox`（`role="dialog"` / `aria-modal` / `sideChatImageDialog`，关闭控件 `sideChatImageClose`），Escape 关闭，且打开不发任何请求（复用原图 URL）。五个文案（含 loading / failed 两份失败态）进全部 21 份词典。
  - 🧪 测试：`tests/sidechat-lightbox.spec.tsx`（图片在预览按钮内且 `aria-label` 前缀为词典文案、点击挂载对话框且 Escape 关闭、`resolve` 拒绝时长不出 hover 预览、打开不产生请求）。
- 🔗 **侧边对话里的行内文件提及可以点开了——而且只认本线程真的产出过的文件**：主对话里 `` `src/client/api.ts` `` 这种行内代码之所以可点，是因为聊天视图给 `MarkdownText` 传了 `fileMentions` 解析器；侧边对话从没传过，所以同一段回答在这里是死文本。现在转录把**本线程自己的行**重建成同一份词汇表：只有真正产出/修改文件的调用（`write` / `edit` / `str_replace_editor` 的目标路径，对齐宿主 `mutationPath` 的集合；`str_replace_editor` 还按 `command` 判别，`view` 这类只读命令不算；失败的调用不算——失败判定改用宿主自己的 `message.isError`，工具抛裸错误时也能识别；`read` 读到的东西、`grep` / `glob` 的搜索根不算产出——否则目录也会变成可点的「提及」），加上交付事件（`deliverables`）的 `files[].path`。token 等于路径或文件名、且**恰好只有一个**匹配才变成提及控件（`title` 是解析后的路径，无障碍名取 `sideChatMentionOpen`），点击经 `openSidebarFile` → `openTab({ type: 'editor', path })` 打开到编辑器；歧义的文件名（两个 `dup.ts`）和集合外的 token 保持原来的惰性 `<code>`。解析不发任何请求：词汇表就是线程自己的行。`sideChatMentionOpen` 进全部 21 份词典。
  - 🧪 测试：`tests/sidechat-file-mentions.spec.tsx`（产出的文件名与全路径可点、交付文件可点、未产出/歧义保持惰性、点击打开到编辑器、打开不产生任何请求）。
- 🐞 **发送收尾只清「发起这次发送的线程」，不再清掉读者刚切过去的新线程**：`handleSend` 在 `sidechat.prompt` 返回后无条件 `setComposer('')`，而 composer 是按绑定线程交换的单份状态——请求在飞时切线程（宿主只在一轮对话认领消息时才落盘，「已发出但还没结束」是常态），读者在新线程刚打的字会被这次收尾一起清掉：没有报错、没有请求，草稿就没了。现在收尾按 `sendThreadKey` 定位：只删该线程的草稿，且只有当前仍绑定该线程时才清 composer。
  - 🧪 测试：`tests/sidechat-send-race.spec.tsx`（在飞时切线程后新线程草稿原样保留、发起的线程仍被清空、绑定未变时照常清空）。
- 📝 **草稿跟着线程走，不再跟着页签跑**：composer 是组件级的单个 `useState('')`，而换绑定时只重置转录缓存、info 徽标与揭示/跟随状态——草稿不重置。于是半个问题会跟着读者跑到另一个线程：归档后回退重绑、或壳重新下发 `tab.meta.threadId` 时，A 线程的文字留在 B 线程的输入框里，一个回车就发错会话。现在草稿按**绑定 threadId** 存：切到没草稿的线程是空的、切回原线程原样恢复、发送只清该线程（其它线程不受影响）、新建线程从空草稿开始且不动既有线程。
  - 🧪 测试：`tests/sidechat-draft-isolation.spec.tsx`（跨线程不串、切回恢复、只清发送线程、新建线程隔离）。
- 🔧 **通用工具行不再同时糊出原始 JSON 和原始输出**：只有 bash / edit / write / read / present 有结构化卡片，其余工具（grep / glob / web_search 以及所有宿主未知工具）落到两个**无标签**的 `<pre>`——一堵转义引号的墙。现在折叠行仍然是「工具名 + 一行参数摘要」（不含原始 JSON、不含结果），展开体拆成两段带标签的区块：`参数` → 原始参数、`结果` → 原始输出，标签在前、参数在结果之前；bash 等专属卡片完全不变。两个标签进全部 21 份词典。
  - 🧪 测试：`tests/sidechat-tool-row-noise.spec.tsx`（折叠行只有摘要、展开体标签顺序、bash 终端卡守护）。

- ✂️ **超长线程被截断时，转录会说明「上面还有更早的历史」**：`sidechat.events` 路由把响应截到最新 8000 条事件时不留任何标记，客户端于是把「截断后的尾巴」当成线程开头——读者看到的第一条就是某个问题的答案，却没有任何解释。现在路由回传一个**增量**布尔 `truncated`（`true` ⇔ **该线程自身的日志超过上限**，即读者看到的是不完整历史——小 delta 轮询同样为 true，字段描述线程而不是单次响应；`events`/`live`/`pending` 形状不变，旧客户端忽略它照常解析），客户端在滚动区内、首个挂载行之前渲染一条 `sideChatTruncatedNotice` 提示；它不占行数、不带行钩子，短线程与显式 `false` 都完全不显示。文案进全部 21 份词典。
  - 🧪 测试：`tests/sidechat-truncation-route.spec.ts`（cap 边界、返回最新的尾巴、delta 路径不报截断、响应保持增量）与 `tests/sidechat-truncation-notice.spec.tsx`（提示在滚动区顶部、取词典文案、不是行、整线程/`false` 时不存在）。

- 🛑 **被停下的轮次不再「悄悄结束」，撞到输出上限也有交代**：`turn/end` 此前只认 `reason.kind === 'error'`，其它结束原因全部丢弃——于是按下停止后转录只是不再增长（分不清「答完了」还是「被杀掉了」），而 `max-tokens` 截断看起来和正常结束一模一样。现在 `aborted` / `interrupted` 会留下一条「本轮已被停止」，`max-tokens` 留下「输出已达上限，回答被截断」（两句不同，因为读者接下来要做的事不同），同一轮内 attempt 的终止原因与随后的 `turn/end` 去重为一条；error 路径与正常完成的行为不变。两句话进全部 21 份词典。
  - 🧪 测试：`tests/sidechat-terminal-rows.spec.tsx`（两种停止原因恰好一条 terminal 行、max-tokens 单独一句、attempt+turn/end 去重、error/completed 不变、视图里确实显示对应文案）。

- 🧠 **侧边对话的「思考」行按 Markdown 渲染，并标出思考字数**：推理正文此前是一段 `white-space: pre-wrap` 的纯文本，模型写的 `**重点**`、`- 条目`、`` `命令` `` 和源码链接都原样糊在读者眼前——这是侧边对话里最后一处与主对话不一致的地方（主对话的 reasoning 是 markdown）。现在思考正文走宿主的 `MarkdownText`，与助手正文同一个渲染组件、同一个 `MarkdownDelegateProvider` 作用域：强调变 `<strong>`、列表变 `<li>`、行内码变 `<code>`，本地 `[文件](<path:line>)` 链接同样被宿主接管、点击经 `betterSidebar.openTab` 打开到对应行。折叠条上同时显示 `sideChatReasoningSummary`（{chars} 字符，取原始正文长度；思考行没有时长数据，因此不编造耗时）。
  - 🧪 测试：`tests/sidechat-reasoning-markdown.spec.tsx`（元素化渲染 / 链接被 claim 且点击打开到行 / 折叠摘要取词典文案）。

- ⌨️ **快捷键与布局组合键不再误发侧边对话的消息**：keydown 此前只认 Enter + Shift + IME，于是 `Alt+Enter`（macOS 上 Option 是打重音／符号的键）、`AltGraph+Enter`（部分布局的切换手势）、`Ctrl+Meta+Enter` 都会直接提交并清空草稿；`Shift+Ctrl/Meta+Enter` 则既不提交也不消费，凭空多出一个换行；按住 Enter 还会一次接一次地连发。现在对齐宿主 composer 的第一道线：修饰键组合（Alt / AltGraph / Ctrl+Meta / Shift+Ctrl|Meta）既不提交也不换行（事件被消费）。`repeat` 的按住事件**永不提交**，但「消费」按它重述的手势判定：重述提交手势（`enter` 的裸 Enter、`mod-enter` 的 Cmd/Ctrl+Enter）时被消费、不叠换行；重述换行手势（`Shift+Enter`、`mod-enter` 下的裸 Enter）时保留原生换行。**活跃 IME 组合优先级最高**：`isComposing` / `keyCode 229` / 正在组合中时，即使同时带 Alt 或 repeat 也整体交还输入法（既不提交也不消费）。裸 Enter / Cmd+Enter / Shift+Enter 的既有行为不变。
  - 🧪 测试：`tests/sidechat-composer-guards.spec.tsx`（两种模式下五组修饰键、提交手势与换行手势各自的 repeat、229 不消费、真实手势不被吞）与 `tests/sidechat-composition-priority.spec.tsx`（活跃组合压过 Alt/repeat）。

- ▶️ **运行中的侧边对话可以同时「发送」和「停止」**：composer 此前是 `running ? 停止 : 发送` 的二元切换——运行中发送按钮直接消失，读者以为不能追问（而键盘 Enter 一直能发，宿主会把消息收进线程的收件箱）。现在运行中两个控件同时留在 composer bar：发送照常排队（恰好一次 `sidechat.prompt`、不会 cancel），停止只 cancel、不发送。可用性按控件各自判断：草稿只决定发送是否可用，**不会**让停止变灰（`busy` 才同时禁两者）；停止之后草稿与发送按钮都保留。
  - 🧪 测试：`tests/sidechat-send-while-running.spec.tsx`（并存且都不隐藏、发送只排队不取消、停止只取消、空草稿只禁发送）。

- 📐 **侧边对话的转录文字跟随宿主的「内容字号」设置**：转录正文（用户气泡 / 助手叙述 / 队列气泡）此前写死 `14px/22px`，转录 chrome（工具与思考行、原始工具文本、用量尾行、交付卡标题与行、提示行、错误条与失败行、队列 meta）写死 `12px/18px`；读者把内容字号调大时只有 markdown 正文变大，周围这些辅助行纹丝不动，层级与节奏就散了。现在正文走主字号轴 `--dsh-content-font-size` + `--dsh-content-font-delta`，chrome 走次级轴 `--dsh-content-font-size-secondary` + `--dsh-content-font-delta-secondary`（与宿主 `MessageItem` 同一套写法），颜色 / 间距 / 气泡几何逐条不动。浮标、运行状态行与 hero 主按钮**不跟随**内容字号——它们是固定的控件档位（`--dsw-font-xs-13` / `--dsw-font-xxs-12`），不属于转录正文。原始工具文本改用 `var(--dsw-font-mono, ui-monospace, SFMono-Regular, Menlo, monospace)`：宿主并没有定义 `--dsw-font-mono`，此前那条声明在计算值阶段被整条丢弃，代码文本其实一直不是等宽。`docs/external-plugin-guide.md` §12 同步补上这条令牌边界（`--dsh-content-font-*` 只准出现在 type 声明里）。
  - 🧪 测试：`tests/sidechat-typography-contract.spec.tsx` 钉住 13 条规则的字号轴、固定 12/13/14px 组合令牌退役、颜色字面量与几何快照不变、以及「内容字号变量只出现在 `font`/`font-size`/`line-height`」；`tests/sidechat-pill-typography.spec.tsx` 钉住浮标/状态行只用宿主真实存在的字号令牌（`--dsw-font-s-12` / `-s-13` 这类零定义名字不得出现）。

- 🪶 **长侧边对话只挂载尾部窗口，滚上去阅读不再被拽回底部**：转录此前一次性挂载整段历史（每张代码卡、表格、图片都在 DOM 里），且每次增长都无条件把滚动条钉到底——宿主在流式期间约每 250 ms 推一次失效，于是长线程既慢，又没法回看刚生成的内容。现在**最多挂载尾部 50 行**（映射本身仍产出全部行，被窗口化的只有 DOM），未挂载的历史折成顶部 spacer（内联 px 高度，按隐藏行数线性）并配「展开更早的 {hidden} 条」按钮：每次再挂 25 行，没有隐藏行时按钮消失，逐段揭到尽头即可把全部映射行重新挂载回来。跟随滚动改成「近底部意图」：`scrollHeight - clientHeight - scrollTop <= 24` 判跟随，跟随时增长只把 `scrollTop` 写到**底部偏移**（不是原始 `scrollHeight`）；**不跟随时**的转录增长不写 `scrollTop`，唯一例外是「展开更早的行」——那一次会按内容高度差补一次偏移（`scrollTop += Δ`，跟随时则钉到新几何的底部），否则读者正在读的那一行会被新插入的行顶走。离开底部后出现「回到最新」浮标：零高度 slot + 贴内容列右缘（不再用 `bottom: 120px` 魔法数），slot 在转录盒内、composer 是它的兄弟节点，因此不会压住输入框。新增 `sideChatRevealEarlier` / `sideChatToLatest` 文案（21 份词典全覆盖）。
  - 🧪 测试：`tests/sidechat-windowed-transcript.spec.tsx`（尾窗 / spacer 线性 / 揭示步长 / 文案取自词典）、`tests/sidechat-scroll-follow.spec.tsx`（近底部跟随、不拽回、回底控件）与 `tests/sidechat-reveal-anchor.spec.tsx`（揭示时按高度差锚定阅读位置、跟随时钉到新底部）；`tests/sidechat-composer-typing-cost.spec.tsx` 仍保持「一次敲键 0 行重渲染」。

- ⌨️ **侧边对话的发送键可配置（Enter / Cmd·Ctrl+Enter），并补上 IME 安全与打字成本**：输入框此前写死「非 Shift 的 Enter 提交」，中日韩输入法还在挑候选词时按 Enter 就会把半成品发出去；旧判断也只认 `isComposing`，Safari 在 `compositionend` 之后才送 closing keydown 的那一路会漏判。现在「侧边卡片」设置页里侧边对话卡片的齿轮下新增「发送键」下拉（`Enter 发送` / `Cmd/Ctrl + Enter 发送`，默认 `Enter`），值存进该功能自己的 `pluginSettings.sidechat.submitKey`（走既有 settings 路由，不新增 host PrefsSchema 字段），已打开的页签即时跟随。IME guard 对齐宿主 composer：`isComposing`、遗留 `keyCode === 229`、`compositionend` 后 10 ms 宽限，且 guard 优先于 Cmd/Ctrl 和弦。顺带两笔成本修复：转录行改为按输入 memo 复用（一次敲键不再重跑未变化行的 `toolArgsSummary` / `formatTokens` / Markdown 渲染），`growComposer()` 的 `scrollHeight` 强制回流挪到下一帧。
  - 🧪 测试：`tests/sidechat-composer-keymap.spec.tsx`（发送键 + IME guard 契约）与 `tests/sidechat-composer-typing-cost.spec.tsx`（长转录下单次敲键 0 行重渲染）转绿；新增 `tests/sidechat-submit-key-pref.spec.tsx` 钉住默认值、`parsePrefs` 对非法值的归一，以及「值确实喂给 `SideChatView`」。
  - 🐞 **设置页的「发送键」在全新配置下显示「—」而不是实际生效的 `Enter`**：插件自有的设置行（`pluginToggles`）此前只读 `pluginSettings[<id>]` blob，新文档里它是空的，select 行于是渲染成「无值」，而 composer 其实已经按 Enter 发送。现在行可以声明 `defaultValue`（值须 JSON 可序列化），首次写入前即显示并返回该值、写入后存储值优先；switch 行行为不变（读不到布尔本来就是关闭）。发送键行已用上它，`docs/external-plugin-guide.md` §4.1 / §8 同步说明这一字段。
  - 🐞 **IME 组合收尾的那个回车不再混进一个换行**：Safari 在 `compositionend` 之后才送 closing keydown，guard 拦住提交是对的，但 textarea 仍会自己插入换行——宿主 composer 的语义是「既不提交也不换行」。现在宽限窗内的回车会被消费（`preventDefault()`），活跃组合中的按键仍原样交给输入法（不消费，避免干扰候选框），Shift+Enter 在任何状态都保留原生换行。
    - 🧪 测试：新增 `tests/sidechat-ime-consuming-enter.spec.tsx` 钉住三种状态（closing 消费不提交 / active 不消费不提交 / closing 下的 Shift+Enter 不消费）。

- 🎨 **「添加到对话」悬浮按钮改用宿主的浮动按钮令牌，不再透出底色**：此前取的是默认主题下带透明度的**菜单**令牌 `--dsw-specific-menu`，在 Markdown 预览里看着正常，到代码/文本视图（CodeMirror 透明底）就整块发虚。现在与宿主自己的选区引用动作（`@deepseek-ai/dsh-message-quotes`）用同一对令牌：常态 `--dsw-alias-button-floating-fill`、悬停与键盘聚焦 `--dsw-alias-button-floating-hover`；几何与扁平边框不变。
  - 🧪 测试：`tests/theme.spec.ts` 新增 1 例钉住 `.selectionPopup` 的两个填充值，并禁止退回菜单令牌与 `interactive-bg-hover`。

- 🪟 **浮层不再把自己的标题栏摆进桌面壳的原生窗口控件带**（[#805](https://github.com/omdsh-dev/DSH-better-sidebar/issues/805) 同根因）：Windows 桌面壳用 `titleBarOverlay` 在视口顶部画原生「最小化/最大化/关闭」，那条带子里的指针事件到不了网页。任务详情浮窗（`FloatingWindow`）的最小顶部距离写死 8px、自身标题栏 34px，× 正好落在带子里点不动；节点详情弹层（`AnchoredPopover`）与 mermaid 放大图工具栏同理。新增 `src/client/viewport-inset.ts` 读标准 `navigator.windowControlsOverlay`（`visible` + `getTitlebarAreaRect()`，订阅 `geometrychange`，`resize` 兜底）求出带高，三处消费者把可交互区压在带子下方；拖拽/重排的纵向下限同步，带子出现时把已摆好的浮层抬起、消失时不主动下拉（用户摆的位置不被最大化/还原弹走）。**只读探测、零配置**：不写 CSS 变量、不写 DOM 属性、不加偏好键、不复活 #430 删掉的 `--dsh-title-bar-strip`；API 缺失 / `visible:false` / 读取抛错一律退化为 0，普通浏览器与网页版的位置与今天逐字一致。
  - 🧪 测试：新增 `tests/viewport-inset.spec.ts`（11 例：API 缺失 / 读到带高 / 高度 0 / `visible:false` / 抛错 / 小数取整 / `y+height` 取值 / 只在值真变时通知 / `resize` 兜底 / `visible` 运行时翻转 / 换源清理监听）；`tests/floating-window.spec.tsx` 新增 6 例（锚点在带内抬起 / 拖拽不越界 / 带子出现抬起 / 带子消失不下拉 / 高度上限让出带子 / 幽灵接口保持原 8px）；新增 `tests/anchored-popover.spec.tsx`（3 例：带内抬起 / 无带子保持原位 / 视口最顶保持历史位置）；挂载 lane 注入假 WCO 断言放大图工具栏 16→52→16 的真实布局。

- **目录目标不再按文件读取**（[#1029](https://github.com/omdsh-dev/DSH-better-sidebar/issues/1029)，同一根因覆盖 [#933](https://github.com/omdsh-dev/DSH-better-sidebar/issues/933)）：打开路径是文件夹时（会话里的目录链接、`sidebar_open` 目录、编辑器地址栏粘贴目录），`fs.read` / `fs.readPage` 返回专用错误码 `fs-directory`；`EditorHost` 捕获后把当前页签升级为文件夹窗口（`meta.dir: true` + 文件树），不再把原始 `"…" is a directory` 错误画成页签内容。升级时先把相对目标按会话工作区解析成**平台原生绝对路径**（Windows 分隔符规整、去尾部分隔符，见 `resolveNativeSidebarPath`）再作为文件夹根——host 返回的层级路径是 `path.resolve` 后的绝对路径，而 FileTree 按请求的根路径缓存层级；根是相对路径或混合斜杠时两者键不一致，文件树会永远停在「加载中」占位。

- 🐞 **侧栏不再被钉死在已删除的 linked worktree 上**（[#960](https://github.com/omdsh-dev/DSH-better-sidebar/issues/960)）：worktree 被外部删除（`git worktree remove`、或直接删目录）后，进程级的路径/顶层缓存仍会把它当作活跃根目录返回，文件树报「文件夹不存在」、git 面板报「不是 git 仓库」，主仓库完好却只能重启恢复。现在缓存命中时会校验目标目录是否仍在（一次 `stat()`，相比它要避免的 ~7ms git 进程开销可忽略），已消失即失效并回落到会话 cwd 对应的仓库顶层。

- 🐞 **任务管理页在 DSH 0.2.2 线上不再整页崩在 `Cannot read properties of undefined (reading 'map')`**：0.2.2 的 `agentTeam` Session 投影不再携带 `members`（上游 Team 包迁移 `122dc3af42` 把名册移出投影，wire 只剩 `enabled` / `tasks` / `failure`），而本插件仍按 0.1.7 的形状读 `team.members.map(...)` —— `members` 是 `undefined` 时这里直接抛 `TypeError`，被面板级错误边界接住，于是「任务管理」整页只剩一行红字和一个永远无效的「重试」。
  - **影响面**：DSH **0.2.2** 线（凡带 Team 包迁移的宿主，含 0.2.2-rc.1 之后）上，只要该会话启用了 Team 模式（`agentTeam` 投影存在），打开「任务管理」即触发；与工作区、会话内容、插件配置无关。重试不会好 —— 投影的形状不会变。0.1.7 / 0.2.1 线不受影响，那些宿主的 `agentTeam` 仍然带 `members`。
  - **修复**：名册改由 **Lead 的 `subagentCatalog`** 重建。0.2.2 的成员真源就是它 —— 团队成员即 Lead 的直接 subagent，catalog 一行一个。实现为「Lead 行 + catalog 行」，名字取 `name ?? label ?? id`；投影新增 `enabled`：为 `false` 时不画团队板，**旧宿主没有该字段时视为启用**，因此这次改动对 0.1.7 / 0.2.1 线向后兼容。
  - **随之消失的两项**（上游已不再提供，不是本次取舍）：roster 的 `phase`（`provisioning` / `failed`）与 per-member `error`。成员状态只剩「运行中 / 待命」；一次失败的 spawn 不会在 catalog 里留下行，名册上没有它的位置。
  - **另一个可观察变化**：团队模式下**所有**直接子 agent 都是成员，不再存在"部分成员"，所以「已完成」折叠组只在**无团队**的树里出现（成员恒为待命），同一父节点下不会再有 done / idle 两个组并存。
  - 🧪 测试：`tests/team-projection.spec.ts` 重写为 catalog 驱动的名册（`enabled:false` 隐藏、旧宿主无 `enabled` 仍显示、Summary 的 run 位优先于 live 驻留）；`tests/tasks-model.spec.ts` 与 `tests/tasks-page.spec.tsx` 改用 catalog 名构造成员，并把"同父下 done/idle 不再共存"写进用例注释。

- **Markdown 文件链接错误恢复**：Windows 路径因转义丢失分隔符时，侧栏会检查有限数量的候选路径；唯一命中时自动打开，多个命中时提供选择。文件不存在时显示可读提示，并提供复制路径、文件管理器打开和重试操作。

- 🛡 **数据安全与保存竞态的一批修复**（[#1146](https://github.com/omdsh-dev/DSH-better-sidebar/pull/1146)、[#1131](https://github.com/omdsh-dev/DSH-better-sidebar/pull/1131)、[#1132](https://github.com/omdsh-dev/DSH-better-sidebar/pull/1132)）：git 路径改为字面匹配（「丢弃改动」不再误伤 a1.txt 这类同名文件）、归档条目拒绝 - 开头并分隔选项、搜索单次失败不再永久禁用引擎、编辑器保存回调加过期守卫、恢复草稿带回自己的 mtime 基线（不再绕过 fs-conflict）、同源多标签页的引用记录不再互相覆盖；发布流程的 workflow_dispatch 默认 dry-run。

- 📝 **Markdown / 文件链接的一批修复**（[#1154](https://github.com/omdsh-dev/DSH-better-sidebar/pull/1154)、[#1043](https://github.com/omdsh-dev/DSH-better-sidebar/pull/1043)、[#963](https://github.com/omdsh-dev/DSH-better-sidebar/pull/963)）：嵌套代码区掩码可稳定还原（不再把整段代码块变成 U+FFFD 占位符）、桌面壳的本地图片按页面基址解析、相对文件链接按会话 cwd 而非仓库根解析（缺失文件不再静默打开仓库根同名文件）。

- 🧵 **侧聊 / 任务 / 推送通道的一批修复**（[#1152](https://github.com/omdsh-dev/DSH-better-sidebar/pull/1152)、[#1149](https://github.com/omdsh-dev/DSH-better-sidebar/pull/1149)、[#954](https://github.com/omdsh-dev/DSH-better-sidebar/pull/954)、[#1108](https://github.com/omdsh-dev/DSH-better-sidebar/pull/1108)、[#1026](https://github.com/omdsh-dev/DSH-better-sidebar/pull/1026)）：切模型后新模型收到 model changed 提示、Tasks 写路由按请求重读可选服务（晚挂载不再永久 503）、agent-opens 增加应用层心跳与永不停止的指数退避重连、单实例 tab chip 标题跟随 registry、任务行与任务板使用同一状态规则。

- 🔍 **mermaid 放大视图只缩放图内容**（[#829](https://github.com/omdsh-dev/DSH-better-sidebar/pull/829)）：白卡固定在视口、打开即适配，滚轮与拖拽不再连白边一起放大。

- 🧩 **编辑器头部也能挂外部按钮了（`registerTabAction`，新能力 `'tabActions'`）**：文件 tab 进的是本插件的 `editor` / `code` 视图，宿主的 `sidebar.right.tab.document.actions` 插槽属于**宿主自己的**文档预览面，于是「上传到云端」「存到云盘」「在 App 中打开」这类由宿主插槽承载的按钮会整体消失（用户实测：禁用本插件后按钮才出现）。现在 `ctx.betterSidebar.registerTabAction({ id, label, title, icon, order, when, run })` 在刷新与文件树开关右侧加按钮：回调拿到 `tabId / tabType / sessionId / path / isDir / title` 与一个 `fail` 出口，失败落进编辑器上方的错误条，同一 (id, tabId) 在飞行中的重复点击被忽略，`when` 抛错只隐藏该注册。说明与「这一面为什么需要自己的扩展点」写进[指南 §7.4](docs/external-plugin-guide.md)。
  - 🧪 测试：新增 `tests/tab-actions.spec.tsx`（10 例：能力声明与初始为空、注册序 = order 升序 + 注册序、重复 id 抛错、旧 disposer 不能拆掉新注册、dispose 清表、头部渲染与 run 上下文、挂载后注册的按钮会补上、`when` 过滤与抛错隔离、异步执行中重复点击被忽略、失败进错误条）。

- 🧩 **插件可以往文件树的行菜单里加自己的动作（`registerFileAction`，新能力 `'fileActions'`）**：此前文件树的右键菜单完全由插件自己组装（打开方式 / 下载 / 上传到此目录 / 复制 / 重命名 / 删除），外部插件没有任何位置能加一项——「把这个文件传到我的云端」这类入口只能另开界面。现在 `ctx.betterSidebar.registerFileAction({ id, label, icon, row, dirs, order, when, run })` 注册的项排在内置打开/下载行之后、复制/重命名之前；`row: true` 再在行右侧「引用」按钮旁加一个悬停按钮（要求同时给 `icon`）。回调拿到的是行的**绝对路径**加上这棵树的根与会话，失败按既有策略落进文件树的错误条（`run` 抛错即 `error.message`），**树只提供入口，不替注册方上传、复制或移动任何东西**；同一 (id, path) 在飞行中的重复点击会被忽略。`when` 抛错只隐藏该注册，不打断文件树。接入面与两条约定写进[指南 §7.3](docs/external-plugin-guide.md)。
  - 🧪 测试：新增 `tests/file-actions.spec.tsx`（12 例：注册序 = order 升序 + 注册序、重复 id 抛错、旧 disposer 不能拆掉新注册、菜单位置、绝对路径/根/会话、目录默认不认领、`when` 判定与抛错隔离、悬停按钮与 `title`/`aria-label`、无图标只进菜单、reject 落错误条且成功静默）。


- 🎬 **侧边栏内置音视频预览**：`.mp4` / `.m4v` / `.webm` / `.ogv` / `.mov` / `.mp3` / `.m4a` / `.aac` / `.wav` / `.flac` / `.ogg` 等容器不再落进 `code` 兜底、被判二进制后只剩「下载查看」。新增内置 `media` viewer（`fetchStrategy: 'mediaUrl'`：音频走 `<audio>`、视频走 `<video>`，`preload="metadata"` 不预下整片，解码失败或地址缺失时仍保留下载链接）；`/sidebar/file` 同步补齐媒体 MIME 表与 HTTP **Range**——单段请求答 206 + `content-range`（后缀区间、越界钳制、越界起点答 416 + `bytes */size`），多段 / 非 `bytes` 头回退整份 200。播放器因此可拖时间轴、不必等整份下载；`?download=1` 的续传同样受益。
- 🧪 测试：`tests/file-stream-route.spec.ts` 新增 Range 真机用例（窗口 / 后缀 / 越界钳制 / 416 / 回退 200 / 视频 MIME）与 `byteRangeOf` 单测；`tests/builtins.spec.ts` 钉住 `media` 的认领面与 `mediaUrl` 策略；`tests/smoke.spec.ts` 钉住媒体 MIME 表；`tests/locales.spec.ts` 的 21 种语言键集对齐覆盖新增 `viewerMedia` / `mediaUnplayable`。


- 🧭 **Diff/内容视图补上「在资源管理器中定位 / 在应用中打开」出口**（[#1092](https://github.com/omdsh-dev/DSH-better-sidebar/issues/1092)）：从对话 diff 卡片进入的文件视图不再是死胡同；宿主可打开本地路径时，页头在刷新/展开旁提供这两个入口，不可用的部署不显示死按钮。

- ⌨️ **终端支持 Ctrl/Cmd+C 与 Ctrl/Cmd+V 复制粘贴**（[#1103](https://github.com/omdsh-dev/DSH-better-sidebar/issues/1103)）：有选区时 Ctrl+C 复制并清空选区，没有选区时仍把 Ctrl+C 交给 shell（SIGINT）；Ctrl+V 粘贴，Ctrl+Shift+C/V 同样可用。macOS 的 Cmd+C/V 走同一条路径。

- 🧭 **空白会话 + 右栏收起时，备用「展开底部面板」不再压住主题左上角按钮**（[#1157](https://github.com/omdsh-dev/DSH-better-sidebar/issues/1157)）：主题把锚点隐藏后仍留在 DOM 里、rect 全为 0，旧逻辑把它当成真实位置并撞上 macOS 红绿灯下限；现在零尺寸锚点按不存在处理，退回右上角兜底。

- 🪟 **Windows「在资源管理器中打开」对含空格 / 逗号 / # / % 的路径不再打开错误目录**（[#513](https://github.com/omdsh-dev/DSH-better-sidebar/issues/513)）：Explorer 改收 `/select,` + file URL 两个参数，URL 只转义 `%`、`,`、`#`，空格与非 ASCII 原样保留；不再让 Node 把整个 `/select,<path>` 加引号。

### v0.30.1

- 🎯 **设置页「侧边卡片」的导航图标不再叠成两个**：插件此前按"宿主设置导航还没有图标通道"的老假设，用 CSS 把兜底齿轮藏起来、再画自己的图标；宿主早已提供按 section id 寻址的 `settings.section.icon` 插槽，而且图标的 DOM 外面多了一层 span，老选择器失效后兜底 SVG 露了出来，与插件图标并排显示。现在改为**走宿主插槽**提供图标，删掉标记 + CSS 遮罩那一套（顺带去掉了一个监听整个 document 的 MutationObserver）。
  - 🧪 测试：`tests/settings-nav-icon.spec.tsx` 钉住图标按宿主给的 `size` 缩放、只用 `currentColor`；真实宿主上用无头浏览器确认导航行只剩一个 `svg`、无残留标记。

### v0.30.0

- 🧭 **适配 DSH 0.2.2-rc.1（本版 peer 下限抬到 `^0.2.2-rc.1`）**：宿主把模型选择从可安装的 `ModelSelectionRef` 换成 agent 自有的 `AgentModel`——`agent.model.select()` 同时落盘并作用于下一步，侧边对话的线程模型选择随之改写（不再自己 install 一份 ref）；`dsh-tools` 移除了 PTC（`tool/ptc-dispatch*`）的事件**类型声明**（运行期仍记录），宿主图标由内联 `<path>` 改为 sprite `<use href="#dsw-icon-…">`。**支持线随之移动**：0.x 的 caret 不跨 minor，因此 DSH 0.2.1 线（`0.2.1-rc.1 ~ rc.5`，即当前的宿主 npm `latest`）请继续固定插件 **v0.28.2**（`v0.29.0` 从未发布到 npm），0.2.2-rc.1+ 请用 **v0.30.0**。
  - 🧪 验证：`typecheck` + 全量 `vitest` + `plugin-mount`（真实 0.2.2-rc.1 宿主 + Chromium）；逐项证据见 [0.2.2 适配记录](docs/plans/2026-11-04-dsh-0.2.2-rc.1-adaptation.md)。
- 🧭 **安装脚本会先查 profile 自带的 `@deepseek-ai/dsh-*` 副本是否混版**（[#1107](https://github.com/omdsh-dev/DSH-better-sidebar/issues/1107)）：profile 里自己装的宿主包会抢在 DSH 安装之前被解析，本插件静态 import 的 `dsh-subagent` 因此绑到混搭版本；混版缺导出时整只宿主只报 `DesktopHostFatalError: required plugins did not activate`，看不到是哪个包缺了什么。`scripts/install.sh` / `scripts/install.ps1` 现在装完会运行随包发布的 `scripts/check-profile-host-tree.mjs`（按 DSH 自己的 profile 解析规则：只看 profile 内的副本、只判定 `dsh-subagent` 精确声明的 `dsh-attachment` peer）——混版就打印两份版本号与修复命令并退出，不再提示重启。README 常见问题补了同一条修复路径（从 profile 的 `package.json` / overrides 移除 `@deepseek-ai/dsh-*` 后 `pnpm install`，或把两份副本对齐到同一版本）。
  - 🧪 测试：新增 `tests/install-host-tree.spec.ts`（6 例，真跑发布脚本：混版退出码 1 并给出两份版本；配对一致 / 只有 subagent 副本 / profile 之外的旧副本被忽略 / 未装插件均放行；并钉住两个安装脚本都调用它、脚本随包发布）。
- 🧵 **父会话进行中开的侧边对话不再写出一份永久不可读的子会话日志**（[#1109](https://github.com/omdsh-dev/DSH-better-sidebar/issues/1109)）：父会话压缩过之后，种子是围绕最后一个压缩检查点按**重编号**复制的，而继承来的 `session-log-deepseek/delivery-accepted` 的 `throughSeq` 是绝对 seq——重编号后它仍指向父会话的位置，于是子会话里出现「水位线不早于它自己的标记」，宿主 v4 读取器直接判日志损坏（`SessionFormatError: delivery throughSeq must precede its marker`）：该子会话从此再也读不出来，连带父会话 `includeDescendants` 导出失败。现在重编号会把这条水位线一起重映射；水位线落在被丢弃的区间（子会话侧没有对应事件）时，该记录整条丢弃而不是伪造一个水位线。**已损坏的历史日志不会被修复**，只是不再产生新的。
  - 🧪 测试：`tests/sidechat-compaction-seed.spec.ts` 新增 1 例（带真实投递标记的压缩父日志：每条存活标记的水位线都必须早于自己、且仍指向父会话标记的同一事件；水位线被丢弃的标记不得存活）。
- 🛟 **原生页签关闭与桌面 Cmd+Q 不再无声丢掉编辑器草稿**（[#1072](https://github.com/omdsh-dev/DSH-better-sidebar/issues/1072) / [#1071](https://github.com/omdsh-dev/DSH-better-sidebar/issues/1071)）：宿主原生右侧栏的页签条（× / 中键 / 上下文菜单 / `page.close`）与桌面壳的退出都没有「可确认」的关闭钩子（`registerCloseHandler` 是同步清理，唯一的阻止方式是 `throw`；桌面 Cmd+Q 走壳自己的 `before-quit` → `app.exitRequested`，页面收不到可取消事件，详见[宿主契约 §C](docs/host-contracts.md)）。插件无法在这两条路径上弹确认，因此改为降低损失：草稿变脏时按 1 s 节流把**实时文档**写入 `localStorage`（key = `sessionId::path`；单条 200k 字符、总计 600k、最多 8 条、FIFO 淘汰），在原生关闭回调与 `beforeunload` 时立即落盘，重开同一文件时提示「检测到未保存的草稿，恢复吗？」。保存成功、确认丢弃、确认刷新 / 就地换文件都会删掉对应备份。
  - 🧪 测试：新增 `tests/editor-draft-backup.spec.tsx`（8 例：节流后读到实时文本、FIFO 上限、超大草稿跳过、与磁盘相同即丢弃、恢复后保存的是草稿、拒绝恢复时打开磁盘内容、无草稿不提示、原生关闭钩子立即落盘）；`tests/editor-unsaved-guard.spec.tsx` 追加 2 例（确认丢弃同时删备份、`beforeunload` 先落盘再拦截）。
  - ⚠️ 宿主侧仍缺：Electron 桌面壳没有 `will-prevent-unload` 对话框，也没有退出前可取消钩子；真正的「保存 / 丢弃 / 取消」需要宿主补能力，届时再接 `confirmDiscardDraft` 并删除这条降级路径。

- 📐 **页面 CSS zoom 不再被误判成页面级 transform**（[#1102](https://github.com/omdsh-dev/DSH-better-sidebar/issues/1102)；贡献者 PR [#1110](https://github.com/omdsh-dev/DSH-better-sidebar/pull/1110) @HootRock）：`body { zoom: 1.15 }` 下 panel host 的 `100vh` 按 zoom 放大（811px 视口 → 约 932.6px），几何自检因此判定「页面被 transform」→ 降级成 absolute、把文档撑高，聚焦 / 滚动会把整个外壳一起推走。现在预期高度按祖先链累积的 `zoom` 归一，宽度与位移仍按原阈值判定，真实 transform 不会被掩盖。
  - 🧪 测试：`tests/e2e/panel-host-zoom.e2e.ts`（Chromium 实测 `body { zoom: 1.15 }` 下不再降级）。
- 🎛 **Changes 的「Git / 本轮文件」切换改用公开组件**（[#1098](https://github.com/omdsh-dev/DSH-better-sidebar/issues/1098)；贡献者 PR [#1101](https://github.com/omdsh-dev/DSH-better-sidebar/pull/1101) @wang-kaopu）：此前自己画一套按钮、还依赖宿主私有 CSS Modules 的哈希类名，宿主一改样式就退化成浏览器原生按钮（方框 + 1px 黑边）。现在改用 `dsh-client-ui-primitives` 公开导出的 `SegmentedControl`，私有类名依赖一并删除。
  - 🧪 测试：`tests/changes-tab.spec.tsx` 覆盖 ARIA 面板关系、键盘导航、lens 持久化与刷新。
- 🎨 **底部工作台的终端不再自带黑底**：终端区域一直是一块纯黑矩形，而周围的 tab 条与面板都不是。原因是 xterm 自带样式表里的 `.xterm .xterm-viewport { background-color: #000 }`，而本插件的规则 `.screen .xterm-viewport` 被 CSS Modules 把 xterm 的类名也哈希了（编译成 `.o8IiwG_xterm-viewport`），真实 DOM 里根本不匹配；即便包上 `:global()`，同权重的规则也会因为 xterm 在 `open()` 时才注入样式表而输在源顺序。现在选择器写成 `.screen :global(.xterm .xterm-viewport)`（`:global` 保命、多一级 `.xterm` 把特异性抬到 0,3,0），`.screen` 自身也不再画 `bg-base`。Chromium 实测：0,2,0 → `rgb(0, 0, 0)`，0,3,0 → `rgba(0, 0, 0, 0)`。
- 🗂 **容器工作区里能直接看到并切换每个子仓库**：`git.status` 早就把发现到的全部根放在 `repositories` 里，但 Git 面板只在「⋯（更多操作）→ 仓库」二级菜单中列出它们——面板顶部既没有仓库名也没有数量，正文默认渲染 `repositories[0]`，于是有三个项目的工作区看起来只有一个。现在发现多个根时，「更改」区块上方渲染一行仓库胶囊（`data-scm-repos`，每个根一个 `[data-scm-repo]`），当前检出以 `[data-active="true"]` 高亮；点击走既有的 `chooseRepo`，读数、写操作与提交图继续被钉在选中的根上。单一仓库工作区不渲染这一行，原菜单入口保留。
  - 🧪 `tests/git-repo-switcher.spec.tsx` 新增 3 例：多仓库逐个列出并可切换、同一检出的反斜杠/尾斜杠/大小写写法只算一个、单仓库不渲染切换行。
- **侧边对话支持图片输入**：可以粘贴截图或选择 PNG / JPEG / WebP / GIF，预览并移除后发送，也支持只发图片。文本与图片整批交给宿主附件服务，历史和待发送队列保留图片预览；刷新或冷恢复后仍可读取。默认上限为 8 张、单张 10 MiB、合计 20 MiB，宿主限制更小时跟随宿主。发送失败保留草稿，网络响应丢失时提示先检查对话；已明确声明只支持文本的模型会拒绝图片。
- 🔖 **编辑器里划选一段文字，主会话输入框里落一枚可点击的引用 chip（发送时展开成路径 + 围栏正文）**（[#888](https://github.com/omdsh-dev/DSH-better-sidebar/issues/888)）：`code` / `markdown` / `jsonl` 编辑面与 Markdown 预览里划选后，弹窗「添加到对话」不再只是把文本塞进输入框，而是插入一枚 chip。这枚 chip 归属本插件自己的 input-trigger source（`betterSidebarQuote`，经 `ctx.inputTriggers.registerSource` 注册）：**点击它会把源文件在侧边栏打开并定位到被引行**，`line`–`lineEnd` 整段闪 2.4 s（皮肤令牌 `--dsw-alias-interactive-bg-hover-accent`，`prefers-reduced-motion` 下减弱）；发送时由该 source 的 `codec.serialize` 还原成与升级前字节一致的 `<相对路径>[:起[-止]]` 表头 + ≤500 字符的围栏正文，超限只留表头。行段末行走模块内的一次性旁路 `src/client/line-target.ts`（key = path + line，最多 32 条），**不写进宿主导航参数**——宿主 `SidebarRightResourceParamsMap.file` 只声明了 `line`。
  - 降级链：宿主没有 `ctx.inputTriggers`、注册被拒、composer 不在可插入相位、`draftRev` 不匹配 → 退回 #1052 内置的不可点击 chip；再退纯文本，最终行为与升级前一致。插不进去的那一次会删掉刚写入的引用记录，不留孤儿 id。
  - 记录存 `localStorage`（`dsh-better-sidebar:quote-refs`，FIFO 200 条）：该模块同时进 core bundle 与 lazy editor chunk，两个模块实例只能靠它互见记录。点击时校验 chip 所属会话，换了会话不跳转（cwd 可能不同，会打开错文件）。
  - chip 只打开右侧栏，**底部工作台没有该入口**（底部 `TabContent → EditorHost` 是同一组件、同样消费 `line`，但本功能未在底部真机验证）。行号取划选时的快照：文件之后被编辑，点击会落到同一行号（可能已偏移），不做锚点搜索。
  - 新增 peer `@deepseek-ai/dsh-client-ui-input-trigger`（`^0.2.1-rc.1`，DSH peer 增至 14 条）；接入面与三级降级写进[指南 §7.2](docs/external-plugin-guide.md)。
  - 🧪 测试：新增 `tests/selection-quote.spec.ts`（27 例）、`tests/quote-flash.spec.ts`（13 例）、`tests/line-target.spec.ts`（8 例）；`tests/conversation-draft.spec.ts` 追加 2 例（chip 的 `source`/`ref` 覆盖不改动 #1052 的默认载荷），`tests/editor-line-nav-mode.spec.tsx` 追加 1 例（同一 chip 连点两次仍跳转、仍闪光）。
- ⚡ **大 Markdown 的 Mermaid 预览不再卡死渲染器（chunk 内测量隔离到沙箱 iframe）**：Mermaid 用 `SVGElement.getBBox()` 量文字，测量节点挂在 `document.body` 上 → 每次测量都刷新整个 DSH 文档布局。真机实测一次 `getBBox` **59–75 ms**（15,418 节点），空 iframe 里只要 **1 ms**；31 张图因此阻塞主线程 >20 s，触发桌面壳看门狗杀渲染器，恢复标签页后循环卡死。现在图表改在隐藏的 `sandbox="allow-scripts"` iframe（blob: 自包含 mermaid UMD + 协议）里渲染，父侧只做 postMessage 收发与 SVG 清洗：**单图 1,500–7,300 ms → 30–104 ms，31 图约 5 s 内完成**，客户端 mermaid chunk 同时从 **7.04 MB → 3.69 MB**。另加共享渲染队列（可见/近视口优先，其余 `requestIdleCallback` 逐张补齐，两次之间让出 16 ms 主线程；**所有图最终都会渲染成图，不再退化为代码块**）与按围栏行数预留高度的占位骨架。设计与实测见 [docs/plans/2026-10-23-mermaid-iframe-isolation.md](docs/plans/2026-10-23-mermaid-iframe-isolation.md)。
- ⚡ **大文档滚动流畅性：渲染让位于滚动、隐藏页签不空转、摘掉全量 DOM 扫描**：图表渲染队列在滚动期间暂停（停止滚动 350 ms 后恢复），并且只服务当前可见的预览——隐藏页签里的图表保持占位、切回时才渲染；`Markdown` 变更触发的两次全量扫描（内联 HTML pass、标题锚点 pass）由「每次 mutation 跑一遍」（实测 8–15 ms/次）改为 80 ms 合并一次；打开文档时的近视口判断改为先批量读 rect、再统一写入，去掉每张图一次强制布局；`.mermaidWrap` 增加 `content-visibility: auto` + `contain-intrinsic-size` + `contain: layout paint style`，视口外的图表不再参与布局与绘制。滚动时不再有后台渲染、全量扫描与视口外 SVG 重绘抢主线程；图表仍会在滚动停止后或进入视口时补齐，不退化为代码块。
- 🐞 **图表渲染失败时直接显示 mermaid 的解析错误**：之前只显示通用「Mermaid 渲染失败」+ 源码块（完整错误只在 hover title 里）。现在错误条下方直接给出 mermaid 报错的首两行（如 `Parse error on line 10 ... Expecting 'SEMI', ... got 'UNICODE_TEXT'`），配合下方源码可快速定位坏围栏；错误信息仍完整保留在 title 中。
- 🪟 **Windows + WSL 工作区：UNC 路径不再被折叠成盘符相对路径**：`resolveAddressPath` 在 Windows 基址下重排分隔符时把每段连续 `\` 折成一个，`\\wsl.localhost\<distro>\...` 的 UNC 前缀也因此被折成 `\wsl.localhost\...`；宿主随后用 `path.resolve()` 把它锚定到自己的当前盘（`C:\wsl.localhost\...`），侧边栏打开 WSL 工作区里任何文件都报 `ENOENT`。现在 UNC 前缀原样保留、只折叠其后的部分（盘符路径行为不变）。
  - 🧪 测试：`tests/worktree-address.spec.ts` 新增 1 例（UNC 绝对路径、工作区相对路径、正斜杠写法都保持双前导分隔符）。
- 🗂 **会话 cwd 是 Git 仓库子目录时不再被上抬到仓库顶层**（[#1024](https://github.com/omdsh-dev/DSH-better-sidebar/issues/1024) / [#1080](https://github.com/omdsh-dev/DSH-better-sidebar/issues/1080)；贡献者 PR [#1070](https://github.com/omdsh-dev/DSH-better-sidebar/pull/1070) @hy5424）：侧边栏根此前被替换成 `git rev-parse --show-toplevel`，聊天里的相对路径文件链接因此解析成 `<repo>/<file>` 而不是 `<repo>/<subdir>/<file>`（ENOENT），文件搜索也搜错根。现在会话 cwd 本身即根，只有会话自己的工具调用证据指向 linked worktree 时才替换；基址先按真实路径规范化，`/var` 与 `/private/var` 这类符号链接拼写不会让嵌套 worktree 被误判到工作区之外（#952）。
  - 🧪 测试：`tests/active-worktree.spec.ts` 新增英文 / 中文子目录两例（修复前均为红）。
- 🧩 **右侧栏的二级菜单不再溢出视口**（[#955](https://github.com/omdsh-dev/DSH-better-sidebar/issues/955) / [#988](https://github.com/omdsh-dev/DSH-better-sidebar/issues/988)；贡献者 PR [#974](https://github.com/omdsh-dev/DSH-better-sidebar/pull/974)）：`layout.css` 的 `@media (prefers-reduced-motion: reduce)` 少了一个 `}`，把它后面六条子菜单翻转规则全吞进媒体查询，默认主题下永不生效；Git 面板「更多操作 → 仓库 / 工作树」还有第二层原因——该入口从不写 `data-dsh-sidebar-submenu`。现在补回括号，并让 Git 面板也发布同一 token（复用 `menu-flip` 同一套机制，没有第二套定位逻辑）。`tests/css-block-scope.spec.ts` 与 `tests/git-view-worktree.spec.tsx` 守护。
- 🖼 **HTML 预览能加载相对 CSS / JS**（[#959](https://github.com/omdsh-dev/DSH-better-sidebar/issues/959)；贡献者 PR [#972](https://github.com/omdsh-dev/DSH-better-sidebar/pull/972)）：`/sidebar/file` 与 `/sidebar/html` 共用的 MIME 表只声明了图片 / PDF / HTML，`.css` / `.js` 落到 `application/octet-stream`，浏览器严格 MIME 检查直接拒收，页面无样式、脚本不执行。补上 css / js / mjs / json / 字体 / wasm 等 web 资源类型；未知扩展名仍回落 octet-stream。
- 📝 **合并模式下换文件前确认未保存草稿**（贡献者 PR [#1083](https://github.com/omdsh-dev/DSH-better-sidebar/pull/1083)）：`EditorHost.openFile` 的 in-place 分支此前直接改写 `path`，viewer 重挂载、草稿静默消失；现在与关闭 / 删除共用同一份脏草稿登记表（`isEditorDirty`），取消则停在原文件，被其它 tab 类型认领或打开同一路径时不弹。新增 `switchUnsavedConfirm` 文案（21 份词典）。
- 🐞 **三笔小修**：分栏窗格唯一标签拖回后不再丢失（[#877](https://github.com/omdsh-dev/DSH-better-sidebar/issues/877)，PR [#922](https://github.com/omdsh-dev/DSH-better-sidebar/pull/922)）；搜索探针同步 spawn 失败时不再抛 `Cannot access 'timer' before initialization` 而失去 plain-walk 兜底（[#995](https://github.com/omdsh-dev/DSH-better-sidebar/issues/995)，PR [#1032](https://github.com/omdsh-dev/DSH-better-sidebar/pull/1032)）；并发同名上传的 rename 争用改为有界重试（PR [#966](https://github.com/omdsh-dev/DSH-better-sidebar/pull/966)）。
- **尖括号包裹的本地链接不再被追加问号**（[#1015](https://github.com/omdsh-dev/DSH-better-sidebar/issues/1015)；贡献者 PR [#1067](https://github.com/omdsh-dev/DSH-better-sidebar/pull/1067)）：行内链接 `[t](<../../../docs/notes/a.md>)` 的尖括号此前被当成 destination 的一部分，改写后变成 `[t](<./a.md>?)`，预览里不再是链接。现在先剥掉尖括号、按内部路径判定，再原样重新包裹；带空格 / 括号的 destination 一并纳入（Windows 反斜杠与标题片段一起归一）。`tests/markdown-navigation.spec.ts` 守护。
- **侧边对话里的本地源码链接可点开**（贡献者 PR [#1074](https://github.com/omdsh-dev/DSH-better-sidebar/pull/1074)）：Side Chat 转录里的 `[source](<E:/Code/project/Foo.java:37>)` 此前按字面量显示、或只能打开 Markdown；现在渲染成文件按钮并在编辑器里打开到第 37 行（`:line`、`:line:column`、`#L24` 行号都认）。新增的 `allLocalFiles` 只对 prose surface 生效，文档预览仍只认 Markdown。
- 🐞 **「侧边卡片」不再给程序化类型发假开关**（[#1009](https://github.com/omdsh-dev/DSH-better-sidebar/issues/1009)）：`hidden: true` 的 tab 类型（内置的 diff 页、dsh-remote 的 `dsh-remote:file`）本就没有 `+` 菜单行和原生 guide 条目，设置页却照注册表给它发了一张卡片——点掉后侧边栏毫无变化，唯一实际效果是 `openTab` 静默拒绝它的打开（差异预览的「展开为独立页签」、远程文件打开随之失效），同一现象也被 dsh-remote 侧报告为「开关无效」。现在清单只列真正出现在侧边栏的类型，`isTabEnabled()` 对 hidden 类型恒为 true（旧版本写下的 `tabsEnabled[id] = false` 不再拦截它们的打开）。`tests/side-card-section.spec.tsx` + `tests/service.spec.ts` 各新增一例守护。
- 🛡 **侧边对话不再可以被归档进死角**（[#949](https://github.com/omdsh-dev/DSH-better-sidebar/issues/949)）：宿主对 `origin: subagent` 的会话行在任何筛选下都不渲染（连「已归档」也看不到），侧聊一经归档就再也捞不回来。现在侧聊的归档按钮对侧线程禁用，并用 tooltip 说明原因（指向「保存为新会话」）；关闭页签仍按 #942 的既定行为归档其会话。
- 🔌 **`agentOpenTools` 的开关读取改成三态**（[#951](https://github.com/omdsh-dev/DSH-better-sidebar/issues/951)）：设置行在重挂载窗口里会缺席，旧实现把「读不到」当成「关闭」并注销 `sidebar_open`，于是工具反复注册/注销、重启后第一轮也不在。现在只有明确 `false` 才注销，并在设置写入成功与 loader 就绪后各重估一次；重复 sync 幂等。
- 📱 **手机端整页不再可上下拖动**（[#1014](https://github.com/omdsh-dev/DSH-better-sidebar/issues/1014)）：`[data-dsh-panel-host]` 的 `height: 100vh` 按大视口解析（地址栏展开时比 `innerHeight` 高），挂载自检误判为「页面被 transform」→ 降级成 absolute 把文档撑高。现在 `100vh` 兜底 + `100dvh` 跟随动态视口，差值归零；不支持 `dvh` 的引擎保持旧行为（#616 的「不依赖包含块」不回归）。

### v0.29.0

- **侧边对话接入 GenUI**：通过现有 `ctx.betterSidebar` 服务新增可选的 `registerSidechatSurfaceAdapter`，支持 GenUI 0.15.0 渲染已结算的助手回复；未注册消费方时保持原 Markdown。
- **子线程归属与生命周期**：保留线程、消息及原始文本块身份；隐藏、切换线程、替换行或卸载后撤销旧回调，交互不会转发到主会话。保留原链接改写缓存、媒体处理与流式状态。
- **冷恢复边界**：仅移除明确标为继承的历史前缀，普通恢复标记不再清掉子线程历史。
- **贡献**：感谢 [@sunxiuguo](https://github.com/sunxiuguo) 的配套实现（[#1033](https://github.com/omdsh-dev/DSH-better-sidebar/pull/1033)）；保留原始贡献提交，并整合最新 dev 与 0.28.2 的冷会话读取修复。

### v0.28.2

- 🛡 **冷会话（detached）的 cwd 改读工作区地址，不再整份解码会话日志**：`sessionQuery.observeSession(..., { projectionMode: 'all' })` 为拿一个 `workingDirectory` 要解码整份 zstd 日志并水合全部投影；而启动期真正并发的是 **fs-watch 每监视目录一帧**、`/sidebar/file|html` 每资源一次、`/sidebar/upload|write` 每次一次——它们都绕过 0.28.1 只覆盖 `/sidebar/api` 的 `cwdOf()` 单飞，所以 39 MB 级会话在 130–180 ms 里被并发整读数十次（0.28.0 的 44 次 OOM、0.28.1 的 36 次是同一路径，不是「去重失效」）。现在 detached 会话的 cwd 走 `sessionPersistence.stat` 的 **header-only** 读（只读第一个 zstd 帧）+ 进程内 memo/在飞去重，`activeWorktreeRootOf` 对 detached 会话直接返回该地址；宿主 attach 后仍跟随 `working_directory` 与 linked worktree。
  - 代价：会话 attach 之前，侧边栏根是原始项目目录而非 agent 最后所在的子目录 / worktree；attach 后下一次 5 s 轮询切回。
  - 📏 **实测（40,157,518 字节会话，本机重建）**：12 个 `session.cwd` + 36 个绕过入口调用并发 → **1 次 header 读、0 次整读、3 ms、RSS +0.3 MB**；同产物用修复前代码（`43db17f`）跑 6 个绕过入口并发 → 6 次整读、峰值 RSS +1002 MB（外推 36 次 ≈ 6.0 GB，与事故 6.2 GB 峰值吻合）。单次整读成本 467 ms / +501.6 MB。方法与边界见[记录](docs/plans/2026-10-27-workspace-cwd-over-cold-reads.md) §5.2。
  - 🧪 测试：`tests/smoke.spec.ts` 重写该组 8 例（header 优先于陈旧提示、header 只读一次、12 并发共享一次 header 读、无 `stat`/`stat` 失败回落客户端提示、live committed 优先、相对 cwd 拒绝为 `bad-request`、`defaultDirectory` 与进程 cwd 兜底）。机制与取舍见 [记录](docs/plans/2026-10-27-workspace-cwd-over-cold-reads.md)。

### v0.28.1

- 🛡 **并发同键冷读合并（OOM 修复）**：全量重启后会话全部转为 detached，12 条 `/sidebar/*` 路由共享的 cwd 解析会对同一会话各做一次宿主冷观察（整份日志读 + 解码；39MB 级会话 × 44 个并发请求 ≈ 1.7GB → OOM）。现在 `cwdOf()` 把**同一会话 + 同一客户端 cwd 提示**的并发请求合并为一次真实读，其余 await 同一结果；不引入 TTL（宿主本身按持久化 revision 缓存已完成冷读），客户端提示参与 key 以免跨提示串味。`tests/smoke.spec.ts` 新增「12 并发 → 1 次冷读」与「不同提示不合并」两例。
- 💬 **侧边对话的渲染与上下文**（贡献者 PR [#1044](https://github.com/omdsh-dev/DSH-better-sidebar/pull/1044) @NolanHo、[#1035](https://github.com/omdsh-dev/DSH-better-sidebar/pull/1035) @NolanHo）：本地图片与交付卡在转录里就地渲染；模型切换重写 system prompt 后，种子仍按最后一次 summarizing compaction 切尾，不再把压缩前历史整段带进新线程。
- **runGit 输出上限加固**（贡献者 PR [#999](https://github.com/omdsh-dev/DSH-better-sidebar/pull/999) @lhh010）：字节封顶后的 chunk 一律丢弃（闩锁）、超时/封顶路径统一销毁 stdio 并 SIGKILL 进程树、stderr 纳入同一预算；病态工作区的结果从「宿主 `RangeError` 崩溃」降为「一次 SCM 刷新失败」。
- **worktree 会话的根选择与地址基准**（[#947](https://github.com/omdsh-dev/DSH-better-sidebar/issues/947) / [#950](https://github.com/omdsh-dev/DSH-better-sidebar/issues/950) / [#952](https://github.com/omdsh-dev/DSH-better-sidebar/issues/952)；贡献者 PR [#956](https://github.com/omdsh-dev/DSH-better-sidebar/pull/956) @yanzhaohui1999）：同一会话不再有两个基准——聊天链接按会话 header cwd 解析、打开/保存不再二次拼接，linked worktree 里也不再静默读到另一检出的同名文件。
- **关闭侧聊页签时归档其会话**（[#942](https://github.com/omdsh-dev/DSH-better-sidebar/issues/942)；贡献者 PR [#981](https://github.com/omdsh-dev/DSH-better-sidebar/pull/981) @mvanhorn）：线程的完整父会话副本不再作为独立会话残留在工作区列表里。
- **编辑器刷新后保留阅读位置**（贡献者 PR [#965](https://github.com/omdsh-dev/DSH-better-sidebar/pull/965) @finley08）：页签重新落座不再回到文件顶部。
- **浮窗右下角缩放手柄不再被 tab 内容压住**（贡献者 PR [#1012](https://github.com/omdsh-dev/DSH-better-sidebar/pull/1012) @yanzhaohui1999）。
- **草稿插入与选区引用**（贡献者 PR [#1002](https://github.com/omdsh-dev/DSH-better-sidebar/pull/1002) @yanzhaohui1999、[#1052](https://github.com/omdsh-dev/DSH-better-sidebar/pull/1052) @UNscientific-9）：@ 提及 / 引用插入不再把输入框里已有的 chip 展平成纯文本；「添加到对话」改为紧凑引用 chip，正文只在发送时展开。
- 🏷 **改名只在标题本来就来自文件名时才跟着改**（贡献者 PR [#929](https://github.com/omdsh-dev/DSH-better-sidebar/pull/929) @yanzhaohui1999；[#915](https://github.com/omdsh-dev/DSH-better-sidebar/issues/915) 后续）：页签调解此前**无条件**把标题写成新的基名，于是**作者自设的标题**会被一次改名悄悄替换掉——宿主的 agent-opens 推送就带着模型自己给的名字（`use-host-feeds` → `openFile(scope, path, title)`），消费插件也可以自己标名字。现在只有标题**等于该页签路径的基名**（也就是打开时由文件名派生的那种）才跟着新名字走；目录改名本来就不动后代（后代基名没变），两处口径因此一致。原生承载面的 `SidebarSurface.pathTabs()` 随之交出每个记录的 `title`（`NativePathTab` 新增字段）。
  - 🧪 测试：`tests/editor-unsaved-guard.spec.tsx` 新增 1 例（同一个文件的两个页签：派生标题跟着走、自设标题原样保留，底部工作台那一路一并断言）；`tests/native-surface.spec.ts` 的枚举断言带上 `title`。判别性实测：把判定换回无条件改写 → 该用例红。
- 🧷 **改名 / 删除的页签调解覆盖后台会话的底部工作台**（贡献者 PR [#929](https://github.com/omdsh-dev/DSH-better-sidebar/pull/929) @yanzhaohui1999；[#915](https://github.com/omdsh-dev/DSH-better-sidebar/issues/915) 后续）：上一批（#912）让调解同时走**原生右侧栏**的记录，但底部工作台那一路仍只读**当前会话**的快照（`pathTabsOf` 吃 `store.getSnapshot()`），而底部工作台是**按会话**存的——后台会话里开着的文件页（`target: 'bottom'` 的打开、或在原生承载面之前持久化下来的布局）既不跟着改名、也不随删除关闭，切回去的下一次保存照样把改名掉的文件 / 删掉的文件重建出来。现在枚举走 `store.getSessionStates()`（**每个已缓存会话**都在内），每行都带上**自己的会话**；写入也不再落到「碰巧在屏」的那个会话上——`updateTab` / `closeTab` 遇到**不在屏的会话**改走定向通道（`store.reduceFor`，与定向 `openTab(seed, scope)` 同一条路：写进那个会话的自己的布局，不发布、不通知），当前会话继续走发布通道、界面照常重渲染。删除仍先问未保存的草稿，且问题问在**内容会话**里（草稿注册表的键是 `sessionId::tabId`）。
  - 🧪 测试：`tests/editor-unsaved-guard.spec.tsx` 新增 2 例（后台会话的底部页面在改名后跟着走、且当前会话既没被写也没被重新发布；删除时按**它自己的**草稿先问、关在它自己的布局里）。判别性实测：把枚举收回「只看当前会话」→ 2 条红；把定向写入换回发布通道 → 2 条红；把草稿确认的会话换成当前会话 → 删除那条红。
- **[#1013] 超过 1000 个分支/远程跟踪引用时仍可访问提交历史**（贡献者 PR [#1018](https://github.com/omdsh-dev/DSH-better-sidebar/pull/1018) @wang-kaopu）：界面显示明确标注的提交列表，保留提交选择与详情。列表读取本地分支、远程分支和当前 HEAD；分页通过 Git 引用、HEAD 与 shallow 边界的状态指纹校验，状态变化时要求刷新。引用输出上限为 8 MiB，引用数量上限为 100,000，shallow 元数据上限为 1 MiB。
- **导出插件图标子路径**（贡献者 PR [#1020](https://github.com/omdsh-dev/DSH-better-sidebar/pull/1020) @wang-kaopu）：增加 `dsh-better-sidebar/icon` 包入口，方便其他包按 `exports` 规则读取 `icon.svg`。
- **恢复提交图的 tag 显示**（#983）：lightweight 与 annotated tag 装饰对应提交，行内与详情卡使用中性描边 pill，不影响 HEAD 与分支样式。Tag 独立按引用名保留前 5,000 条，并复用 8 MiB 输出上限（超限省略完整行之外的 tag，不让整页失败）；不计入 1,000 分支上限。Tag 清单纳入分页指纹，创建、移动或删除 tag 后旧游标要求刷新。
- 🐞 **重新载入后保存不再死锁在 `fs-conflict`**（[#1059](https://github.com/omdsh-dev/DSH-better-sidebar/issues/1059)）：文件内容没变、只有修改时间变了（`touch` / `git checkout` / 格式化工具）时，编辑器的保存基线只在内容变化时刷新，重新载入拿到同样的文本后仍发送旧 `expectedMtimeMs`，宿主持续拒绝保存。现在：① 保存基线也跟随每次重新载入的 `mtimeMs` 更新；②「Reload from disk」发现磁盘文本与载入内容一致时**就地更新基线并保留草稿**，不再经过会丢草稿的脏确认，只有文本确实变化时才走原来的脏保护重载。真正的文件切换仍走原来的模式 / 草稿 / 脏标记重置。`tests/text-editor-save-baseline.spec.tsx` + `tests/editor-conflict-reload.spec.tsx` 守护。
- 🐞 **桌面壳兜底入口避开标题栏左侧系统按钮**（[#992](https://github.com/omdsh-dev/DSH-better-sidebar/issues/992)）：macOS 桌面壳的原生红绿灯不在命中测试栈里，旧走查退到视口左缘（`left=4`）时会把入口压在系统按钮下。现在 darwin（非全屏、标题栏行）把左移下限抬到标题栏保留区 88px；下限之上仍无空位时接受与宿主内容重叠——空白会话没有别的底部工作台 opener，不隐藏唯一入口。web 保持原来的 100 步有界走查。`tests/dock-fallback.spec.tsx` 守护。
- ⚡ **页签内容不再因无关重渲染而重读整份文件**（贡献者 PR [#1057](https://github.com/omdsh-dev/DSH-better-sidebar/pull/1057) @UNscientific-9）：页签 body 拿到的 `scope` 对象此前每次渲染都新建，而编辑器、差异预览、侧聊都拿它当记忆化/副作用的依赖；只要某个**被比较的字段**变了（在文件树里展开目录走 `expanded`，以及 `revealed`、语言切换、页签注册表更新），差异预览就会重跑全文改写、「内容」页重新读取整份文件并闪一下加载态。现在 `scope` 由 `useSessionScope` 按会话与 cwd 缓存，页签内容、差异页签、以及徽标 / 右侧动作区 / `+` 菜单的注册表接口共用同一份稳定对象（后三者是对外部插件公开的接口，插件对 `scope` 做记忆化不再逐渲染失效）。差异预览「内容」页的刷新改由表头刷新按钮驱动——它此前只靠这种副作用顺带刷新，改稳之后会失去刷新路径。
- **Markdown 链接里的 Windows 反斜杠**（贡献者 PR [#1055](https://github.com/omdsh-dev/DSH-better-sidebar/pull/1055) @z11y11w）：`[x](C:\ws\_analysis\r.md)` 的 `\_` 被 Markdown 当作转义，路径少一个分隔符（变成 `C:\ws_analysis\r.md`），点击后 `ENOENT`。源代码改写现在把本地 destination 的反斜杠统一成正斜杠（Windows 两种写法都接受），UNC 前缀保持 `\\`，避免被解析成协议相对的 `//host/share`。修复 #1037。
- **右栏展开时仍可开关底部工作台**（贡献者 PR [#1053](https://github.com/omdsh-dev/DSH-better-sidebar/pull/1053) @WinterXMQ）：会话头的底部工作台开关此前在宿主右侧面板展开时整枚隐藏，导致「先开右栏就再也打不开工作台」，必须先收起右栏。现在照常显示（它在会话头 utilities，与右栏那簇控件分属两列，不会重叠）。空白会话的 fixed 兜底入口保持原行为：那个入口锚在右栏控件左侧，展开时锚点落在面板内部。`tests/bottom-toggle.spec.tsx` 守护。
- ⚡ **卡顿扫描与一轮低风险收敛**（前端页面 + 宿主 `/sidebar/*` 请求；逐条取证与误报核实见[扫描记录](docs/plans/2026-10-24-perf-scan.md)）：
  - **文件树在隐藏页签里不再干活**：宿主把访问过的页签 body 常驻挂载，此前每个隐藏的文件树仍会在窗口获得焦点、刷新 tick 或另一个树展开目录时发 `fs.trees` 并重渲染整棵树；现在停靠树在隐藏时不加载（含折叠链预加载：隐藏后才返回的在飞层不会再拉下一节）、不监听焦点刷新，重新可见时由目录 watcher 对整套被 watch 的目录发一次批量 `fs.trees`（此前是每目录一次 POST；隐藏期间恰好没有缓存且展开集身份同时变化时最多两批，超过宿主 64 条路径上限仍按上限拆批）。
  - **任务图滚轮缩放改为每帧一次提交**：高回报率滚轮/触控板此前每个 wheel 事件都重绘整张图，且每帧只保住一步缩放；现在与平移共用 `frame batcher`，同一帧的缩放量按步夹紧后完整复合、只提交一次（与逐帧应用等价）；背景拖拽期间滚轮让位给拖拽，避免两种手势互相覆盖。
  - **侧聊打字与流式输出不再重扫整段转录**：用户/助手行的本地图片与链接改写按**行对象**缓存（未变化的行在既有 `sidechat-transcript` 里本就是同一对象），输入框每键与每次流式 push 只重算变化的行。
  - **Git diff 只解析一次 + 默认展开有预算**：变动页此前对同一份 patch 在 header 统计与文件行里各解析一遍（≤8MB 在 UI 线程跑两次），现在共用一份解析；默认展开按「变更行预算 2000」封顶，大 commit 不再一次挂载数千行（首屏仍有内容，其余文件一键展开）。
  - **提交图历史行只挂载视口窗口**：`data-graph-count` 仍报整页条数，DOM 只保留视口 ± 8 行，上下留白维持真实滚动条与「加载更多」哨兵位置；深历史滚动/追加不再线性增长。
  - **宿主侧两处常驻成本**：`/sidebar/bundle/*.js` 的 `HEAD` 不再为响应体 `readFile`（ETag 冷路径仍读一次算内容 hash，memo 命中后不读；客户端每次 HEAD 都在 GET 之后，因此实际是热命中）；`active-worktree` 在 15s TTL 到期、会话事件游标（`session.seq`）未动**且已解析到 git 顶层**时直接续期，不再重复快照/扫描最多 4000 条事件（实测 miss 9.6–44.7ms，空闲的 5s 轮询每到第三个就踩中）；非仓库/探测失败仍按 15s 重探，父目录后来 `git init` 或探测暂时失败都能恢复。
  - 🧪 测试：`tests/tasks-page.spec.tsx`（同帧 5 次滚轮只提交一次且缩放量等于合计；同帧复合与逐帧应用等价；拖拽期间滚轮被忽略）、`tests/file-tree-dir-watch.spec.tsx`（re-arm 单次批量回调）、`tests/file-tree-batch-load.spec.tsx`（隐藏零请求、回屏恰一次批量、折叠链在隐藏后才返回时不继续预加载且回屏后接续）、`tests/editor-host.spec.tsx`（隐藏树对窗口焦点零提交、回屏一次批量）、`tests/sidechat-markdown-labels.spec.tsx`（输入框连敲两键：未变化行改写 0 次）、`tests/diff-files-collapse.spec.tsx`（默认展开按行预算 + 复用调用方解析）、`tests/git-graph-windowing.spec.ts` + `tests/git-graph-ui.spec.tsx`（窗口/留白/滚动跟随/页替换夹紧；隐藏时不留视口观察者）、`tests/bundle-route.spec.ts`（HEAD 无 body）、`tests/active-worktree.spec.ts`（游标未动不重扫、游标推进重扫、非仓库/失败仍按 TTL 重探、无游标宿主回退旧语义）。每条都在旧代码上先复现失败（见扫描记录 §3 与 §7）。
- **任务图展开修复**：平移画布后，聚合卡和 Agent 卡的下一次点击不再被误判为拖动；展开聚合与查看详情恢复正常。
- **任务图性能**：卡片内容使用独立 memo 边界，平移与布局补间不再重复渲染内容；布局用索引和显式栈替代逐边查找与深递归，同次宽度适配复用相同列数的布局。2000 个非根 Agent 的纯布局对照及 200/500 Agent 真浏览器证据见[验证记录](docs/plans/2026-10-23-tasks-folding-performance-validation.md)，布局加速不外推为整页加速。
- **任务页拖拽改为每帧一次更新**：图模式背景平移、后台任务浮窗标题拖动、锚定弹层拖动不再按鼠标事件频率重绘（高回报率鼠标下此前每个 pointermove 都提交整块画布）；松手同步落位，点击判定与最终位置不变。实测同一帧内 100 次移动的画布提交由 98 次降到 1 次。
- **已结束分支整体聚合**：只有整条分支全部结束才自动聚合；仍有运行后代、当前查看路径或未知子代理目录的分支保持可见，聚合计数覆盖隐藏的 Agent 后代。
- **四项独立自动规则**：复用设置齿轮与现有偏好存储，分别控制已结束叶子聚合、已结束分支聚合、同一父级至少 3 个空闲队友聚合（workflow 内沿用原规则，也受空闲开关控制），以及 Agent 总数至少 8 个时后台任务抽屉自动收起，默认全部开启。未手动操作时设置即时生效；手动展开或收起始终优先。

### v0.28.0

- **正式版支持线前移到 DSH 0.2.1-rc.1+**：13 条 DSH peer 下限统一为 `^0.2.1-rc.1`，开发依赖、CI 与安装脚本使用精确 RC 基线。不新增运行时兼容层、不改功能实现。
- **沿用已发布 alpha 的功能**：上游 alpha.5 → rc.1 完整源码树差异共 355 项，全部为 `package.json`，源码零变化；本次仅同步版本、依赖声明与文档。伴随依赖调整为 Cordis peer `^4.0.5` / dev `4.0.5`、group `1.0.5`、schemastery `~3.18.5`，include 保持 `1.0.10`。
- **发布渠道切换至 npm `latest`**：插件 v0.28.0 即将接管 `latest`，现有 workflow 按正式版本号自动选择该标签，无需修改。**宿主 npm `latest` 此时仍是 0.2.0-rc.2，不能安装本版**；该宿主必须固定插件 **v0.26.1**。DSH 0.2.1-alpha.5 用户固定 **v0.28.0-alpha.0**；0.2.0-rc.1、0.1.7 及更早支持线保持原指引。用户已明确接受两个包的 `latest` 不对齐风险。
- **RC 验证独立取证**：结果见 [DSH 0.2.1-rc.1 适配记录](docs/plans/2026-10-17-dsh-0.2.1-rc.1-adaptation.md)；未完成的检查保持待验证，不沿用下方 alpha 发布时的测试数字。

### v0.28.0-alpha.0（预发布）

- **支持线前移到 DSH 0.2.1-alpha.5+**：13 条 DSH peer 使用 `^0.2.1-alpha.5`，开发依赖与 CI / 安装脚本钉精确基线。0.2.0-rc.2 用户请固定 npm 已发布的 **v0.26.1**（v0.27.0 尚未发布）；本 alpha 使用 `dsh-better-sidebar@0.28.0-alpha.0`，不是 `latest`。
- **宿主 Connection 准入**：HTTP/WS 路由统一调用 `ctx.connection.requestRejection(req)`，不再依赖已删除的 `webRuntime` 或插件自建信任例外。
- **移除 runtime invariants 接入**：上游删除 `@deepseek-ai/dsh-invariants` 与 `/invariant` 子路径，本插件同步移除 companion、类型与发布入口；压缩种子测试继续使用公开的 surface fold 和 seed validator。
- **当前执行目录接入**：文件 / Git / 终端与新建 sidechat 跟随会话 `working_directory`；live 读 workingDirectory，cold 用 sessionQuery all projections 并释放 lease，linked worktree 保持 base-keyed，新 sidechat seed 尾部盖章当前 cwd。
- **宿主伴随 API / 依赖**：补齐 `TerminalBlockLabels.commandLine(line)` 与 21 份词典；同步 Cordis `4.0.5`、schemastery `~3.18.5-alpha.2`、group `1.0.5-alpha.2` 与 include `1.0.10`，不直接钉 loader 或设置 override。alpha.5 优先用 package 的 `engines.dsh` 判断兼容性，本插件不新增该字段，继续用 13 条 DSH peers。
- **验证记录**：[发布整合验证](docs/plans/2026-10-17-alpha-release-validation.md) 收录最新 dev 的 221 文件 / 2681 用例单 worker 通过、真实 alpha.5 挂载与 Context 三态联动验证；[初始适配记录](docs/plans/2026-10-16-dsh-0.2.1-alpha.5-adaptation.md) 保留适配阶段证据。
- **提交图使用完整可用高度**：移除 `min(60vh, 460px)` 高度限制，更改区下方到固定底栏之间的空间全部分配给图谱；打开差异预览或缩放窗口时自动调整。长历史仍在图谱内部滚动，待提交文件很多时保留原有外层滚动，避免把整个页面撑高。
- **dsh-context 可选联动**：Context 侧栏入口可用时，在 Agent 详情、后台任务输出窗和会话标题栏提供诊断入口；后台任务仅查看明确的真实属主，不改变任务输出观察或停止命令的会话语义。跨会话先定位目标再打开 Context，复用其他分栏已有的标签；用户继续导航时取消，等待最多 10 秒。未安装、禁用或仅显示会话标签页时隐藏入口，不修改上下文、不恢复 Agent 执行，也不修改 dsh-context 偏好。全部入口共用 Cordis 作用域内的可选适配器，空闲时不新增轮询。

### v0.27.0

- 🌿 **Git 页面重做：VS Code Source Control 结构 + 只读提交图（同一页签）**（[#941](https://github.com/omdsh-dev/DSH-better-sidebar/issues/941)，贡献者 PR [#944](https://github.com/omdsh-dev/DSH-better-sidebar/pull/944) @hairyf + [#969](https://github.com/omdsh-dev/DSH-better-sidebar/pull/969) @vlln）：「文件变动 > Git」的内容区改为 Source Control 结构——可折叠的 Changes（多行 Message + 仅填草稿的 Generate、Merge / Staged / Changes 三组各自独立折叠与计数、整行 hover）与 Graph 区、常驻底栏（可点击分支 + `*`/`+`/`!` 标记、upstream 的 `↓`/`↑` 与安全 Pull-then-Push）；Push/Pull 与 worktree·子仓库选择移入 More Actions；提交只消费已暂存项，冲突 / 空消息 / 无暂存时禁止，草稿按会话·仓库·worktree 隔离。Graph 区由 **#969 的有界只读引擎**渲染（专用 `git.graph` 路由：子先于父的拓扑序、分支筛选、游标失效显式返回 `graph-stale`、每页 200 / 偏移 10000 / 分支 1000 / 进程 10 s / 输出 8 MiB 上限，超限报错不静默截断；泳道连线与引用徽章用主题状态色，hover 卡片与提交详情卡；**纯读取**——不 checkout / fetch / 改任何 ref）。底部预览面板改为固定三签 `提交详情 / 内容 / 差异`（有内容才有差异，读操作落在内容签）。**设计取舍与实施偏差见 [docs/plans/2026-10-16-git-page-vscode-scm-merge.md](docs/plans/2026-10-16-git-page-vscode-scm-merge.md)**（贡献者 PR [#939](https://github.com/omdsh-dev/DSH-better-sidebar/pull/939) @hairyf 的官方下划线 Tabs 镜片切换保留；第三个「提交图」镜头刻意未上线）。
- 🌿 **页签名「文件变动」→「Git」**（贡献者 PR [#968](https://github.com/omdsh-dev/DSH-better-sidebar/pull/968) @vlln）：21 份词典、两份 README 与相关测试同步（页签内部镜头名保持现状）。
- 🐞 **变更面板两侧行数不再相加**（[#908](https://github.com/omdsh-dev/DSH-better-sidebar/issues/908)，贡献者 PR [#909](https://github.com/omdsh-dev/DSH-better-sidebar/pull/909) @UNscientific-9）：`MM` 文件的两次读数各自成字段（`staged` / `unstaged`），每个分组只读自己那一侧，Merge 组不印行数——同一行被两次 diff 看见时不再印成 `+2 −2`。
- 🐞 **git 命令遇到 `dubious ownership` 不再整页失效**（[#690](https://github.com/omdsh-dev/DSH-better-sidebar/issues/690)，贡献者 PR [#827](https://github.com/omdsh-dev/DSH-better-sidebar/pull/827) @yanzhaohui1999）：守卫按**单条命令**应答——git 自己指名被拒的仓库目录，插件只对那次调用注入 `-c safe.directory=<dir>`（不写配置文件、从不用 `*`，下一条命令重新面对守卫）。
- 🐞 **工作区根目录自身是仓库时，子目录里的独立仓库不再被藏起来**（贡献者 PR [#607](https://github.com/omdsh-dev/DSH-better-sidebar/pull/607) @iasiv5）：仓库发现改为**有界深度 BFS**（≤3 层、零子 git 进程、跳过隐藏目录 / 符号链接目录 / `node_modules`），root 与各层子仓库同属一个候选集合；发现根按 realpath + Windows 正斜杠归一（同一个检出不会以两种拼法出现两次）。
- 🐞 **「本轮文件」三处修正**：按**会话 cwd 解析完整路径**、同一文件的相对与绝对写法归入同一行（[#875](https://github.com/omdsh-dev/DSH-better-sidebar/issues/875)，PR [#886](https://github.com/omdsh-dev/DSH-better-sidebar/pull/886)）；**PTC（`<code>` 内）文件调用可见**（[#913](https://github.com/omdsh-dev/DSH-better-sidebar/issues/913)，PR [#921](https://github.com/omdsh-dev/DSH-better-sidebar/pull/921)）；操作改为一行一条**按时间倒序平铺**、不再按文件分组（PR [#940](https://github.com/omdsh-dev/DSH-better-sidebar/pull/940) @hairyf）。路径解析与 PTC 支持来自 @wang-kaopu，平铺操作列表来自 @hairyf。
- ⚡ **`changes.ops` 空窗不再重复整窗**（[#870](https://github.com/omdsh-dev/DSH-better-sidebar/issues/870)，贡献者 PR [#885](https://github.com/omdsh-dev/DSH-better-sidebar/pull/885) @wang-kaopu）：游标改由客户端显式传递（不传 = 从最早一条起，含 seq 0），primed 之后请求带 `wait` 挂在宿主侧等下一个工具事件（25 s 上限）而不是每 2.5 s 重放同一窗；路由体移入 `src/changes-ops.ts`，并保留 PTC 四种事件类型。
- **修复选中行错位与异常边框**：整合提交图时误删了 Git 文件行与本轮操作行共用的选中声明，留下的选择器串到了缩进参考线规则，导致选中文件脱离分组。恢复原有主题背景与行内标记，不改变图谱高度或滚动结构；`tests/theme.spec.ts` 与真实挂载 `tests/e2e/git-layout.e2e.ts` 覆盖选中前后布局、暂存与未暂存同名文件、冲突行和窄侧栏。滚动状态保持测试默认使用独立临时仓库，避免复用旧目录。
- **侧边对话从最近一次 summarizing compaction 起种**（贡献者 PR [#964](https://github.com/omdsh-dev/DSH-better-sidebar/pull/964) @NolanHo）：新子会话不再全量复制父日志，保留必要的事件结构与成组记录；新增真实宿主校验器回归。
- 🧪 测试：新增 `tests/git-scm.spec.tsx` / `git-graph-ui.spec.tsx` / `graph-layout.spec.ts` / `changes-ops-route.spec.ts` / `e2e/git-graph.e2e.ts` / `e2e-aggregate-auth.spec.ts`，改写 `changes-tab.spec.tsx`（底部面板三签、图谱区在 Git 镜头内）、`git.spec.ts`（porcelain v2 状态与发现根归一）、`git-view-worktree.spec.tsx`（图页竞态）、`unbounded-caches.spec.ts`（长轮询契约）等 20 余份既有 spec；删除随内联图退场的 `git-graph.spec.tsx`。

### v0.26.1

- ⚡ **稳态开销治理：0.25 引入的常驻轮询、每 tab 成本与 `keepMounted` 的无界复利**（社区反馈「0.24 没问题，之后就会卡」——侧栏在前台开久了卡、多轮对话后 DSH 卡、重装重启又暂时好；分界线经产物级 A/B 落在 v0.25.0，v0.26.0 的 git 轮询修复没触及这些；方法与全部实测数字见 [docs/plans/2026-10-15-perf-steady-state.md](docs/plans/2026-10-15-perf-steady-state.md)）：
  - **两个 500ms 表先治**（v0.25 引入，实测单 tick 0.5→9.7ms、最坏约 3 500 次强制布局读取/秒，且**无论是否可见都在跑**）：宿主右侧面板展开态改**全模块一条共享表**（引用计数，隐藏即 `clearInterval`，恢复即补读）；空白会话的兜底入口只在它**真的渲染**时建表（此前 interval 注册在 early return 之前，渲染 `null` 也照跑），让位走查 400→100 步（400px），隐藏期间不测量不写 state。同批：`settings-nav-icon` 的 `document.body` 观察者改 **rAF 合帧**并去掉 `characterData`（流式 token 改动文本节点不再逐次触发全文档查询）、`use-center-column` 的 1.5s 兜底表只在「一列都没有」时 armed（此前周期与复核窗口等长，注释声称的 query-free 快路径永不生效）、`session-phase` 隐藏时不请求且值未变不 `setState`（blank 会话不再每秒重渲染）。
  - **「每 tab」收敛成「每会话」**：`use-session-root` 重写为按会话引用计数的共享 store——一条 5s 表，只在 ≥1 个**可见**订阅者时存在，页面隐藏停表、恢复/聚焦/取消 park 立刻补刷；native tab body 传自己的 `visible`（宿主对 parked body 报 false）。文件树目录 watch 与侧边聊推送同样按可见性门控（parked 不建 socket、不做重列、恢复即重连补刷）。**此前每访问一个页签就永久多一条「每 5s 一次 `git rev-parse` 子进程 + 4 000 条事件回扫」**——`cwdOf()` 被 12 条 `/sidebar/*` 路由共用，实测每次未命中 9.6–44.7ms。
  - **`keepMounted` 保留语义、加上界**（切走不卸载仍然成立，草稿/滚动/展开态照旧）：`git-status.slots` 释放归零即删并按 256 上限淘汰、`ops-stream.streams` LRU 32（保留 `seq` 游标，parked 页签回来仍折到错过的写操作）、`state.bySession` LRU 32 且 `getSessionStates()` 不再每次整份复制（`syncExpanded` 原先每次 store notify 都 O(会话数) 复制）、`previewScrollMemory` 64、`commitDrafts` 32、`pendingAnchors` 写入时按 TTL 清扫。
  - **宿主侧**：`active-worktree` 加在飞去重（并发 8 次只 spawn 一次）、`ACTIVE_ROOT_TTL_MS` 3s→15s（与客户端 5s 轮询错配导致**每次都未命中**）、三个模块级缓存加 LRU 上界（512/512/256）；`git.ts` 的两条 `--numstat` 加 pathspec（未忽略的大目录下从「两条全仓库 diff」变成零条，未跟踪路径不参与）并给 `runGit` 加 **8 MiB 输出上限**与产出侧行数上限；单层 `fs.tree` 补 `ProbeGate`、折叠探测每层封顶 32 且截断层不探测；`sidechat.events` 冷线程加 `(revision, size)` memo；`agent-opens` 每会话队列封顶 64；teardown 主动关闭三个 `noServer` WSS 的**已接受连接**（ws@8 的 `close()` 不会终止在连 socket，句柄会活到浏览器断开）。
  - 🧪 测试：新增 `tests/steady-state.spec.tsx`（跨模块门禁：非 blank 会话只允许**一条** 500ms 表且**不得**有 5s 表、页面隐藏时零表、兜底入口在场但渲染 `null` 时命中测试必须为 0、`session.cwd` 请求必须为 0；末节是**客户端 `setInterval(` 站点清单**——新增未登记的周期任务即红，登记了门控词却删掉门控也红）、`tests/right-panel-open.spec.tsx`、`tests/session-phase.spec.tsx`、`tests/session-root-poll.spec.tsx`、`tests/unbounded-caches.spec.ts`；扩展 `dock-fallback` / `settings-nav-icon` / `center-column-locator` / `file-tree-dir-watch` / `use-sidechat-push` / `state` / `active-worktree` / `git-worktree` / `fs-tree-probe-gate` / `sidechat-routes` / `smoke` / `agent-opens` / `git-status-poll` / `subagent-live-polling` / `subagent-jobs-view` 共 15 份既有 spec；判别性由逐条「临时回退 → 对应用例变红 → 还原」实测。`tests/e2e/perf.e2e.ts` 新增 `steady-state` 指标与两条硬断言（兜底入口不渲染即不得命中测试；`session.cwd` 必须按会话而非按访问过的页签计数）。
  - **明确未做**：关闭 `keepMounted`（用户选定保留语义 + 加上界）、文件树/侧聊列表虚拟化、CSS `:has` 回潮、任何宿主侧改动、给 perf lane 加耗时阈值门禁。**无公开接入 API 变化**（`ctx.betterSidebar` / TabDescriptor / FileViewerDescriptor / localStorage 格式均未动）。

### v0.26.0

- ⚡ **git 状态轮询不再拖慢界面**（[#212](https://github.com/omdsh-dev/DSH-better-sidebar/issues/212) 后续；设计与实测见 [docs/plans/2026-10-13-git-poll-ladder-and-idle-notify.md](docs/plans/2026-10-13-git-poll-ladder-and-idle-notify.md)）：一次抓取是 `git status --untracked-files=all` 加两条全仓库 `--numstat`（4 个进程），在**未忽略的大目录**（嵌套 `node_modules`、pnpm store，就是「根锚定 `/node_modules` 盖不住子目录」那种仓库）上实测 **59,631 条 / 9.24 MB / 0.131 s**，而截断上限是在整份输出产出并解析成五万多个对象**之后**才生效的。三处一起收：
  - **编辑器 gutter 不再持有轮询**——它此前把**功能开关**当成了页签可见性传进共享 store，而那个参数正是启动定时器的开关；加上原生页签 `keepMounted`（切走不卸载），**只要打开过任何一个文件，整页生命周期就每 2.5 s 跑一次那个扫描**，哪怕你正在打字。现在它只读共享答案、只在**换文件或保存**时各重读一次；页签不可见时连订阅都不建立。
  - **节奏降到 30 s 起，并按实测自动退档**——往返超 750 ms / 2 s / 5 s 依次退到 60 s / 180 s / **停止自动轮询**（快响应自动回落；暂存、提交、丢弃、保存、手动刷新这类事件驱动的刷新永远即时，也是恢复通道）。文件列表与染色条目的语义零变化，只是后台不再常驻 git 进程。
  - **空闲轮询不再触发重渲染**——store 的 `notify()` 原先每 tick 无条件自增 `version`，而它就是 `useSyncExternalStore` 的 snapshot，于是**每个消费者每 2.5 s 整体重渲染一次**（文件树那一列逐行重算 git 状态也在其中），即便数据一字未变；现在只有真的变了才通知。
  - **linked-checkout 清单的计数改单命令**——变动页的 worktree 选择器每 30 s 为**每个** checkout 跑一次完整 `status()` 只为读条目数，现改为一条轻量 `status --untracked-files=normal`。**一处刻意的语义变化**：未跟踪**目录**计 1（此前展开计入每个文件，而且数字还被 2000 上限悄悄截断）。文件树与变动页的逐文件行不受影响。
  - 🧪 测试：新增 `tests/git-status-poll.spec.tsx`（7 例：非轮询消费者不得启动定时器、非轮询先到不阻塞后来的轮询者而轮询者离开即停表、空闲同结果不通知、30 s 基线、慢往返退档与快响应回落、极慢往返停止自动轮询且事件刷新可恢复、不可见不订阅）；`tests/editor-git-gutter.spec.tsx` +3（在屏编辑器推进 120 s 仍只读一次、不可见完全不订阅、换文件与保存各只重读一次而纯重渲染不重读）；`tests/git-worktree.spec.ts` +1（未跟踪目录计 1，完整 `status()` 仍展开）。判别性：分别回退空闲守卫、`poll` 归属与 gutter 的 `poll: false`，对应用例当场红（已逐条实测）。同批还把 `.delta/` 加进 `vitest.config.ts` 的 `exclude` 与 `eslint.config.js` 的 `ignores`——那是 DSH worktree 通道留下的陈旧检出，`.git/info/exclude` 忽略它，但这两个工具只读各自的配置，不排除时本地 `pnpm test` 会报 6 文件 / 7 用例**假红**、`pnpm lint` 报 1115 errors（`eslint` 的「点开头目录默认也不进」那句注释同时订正）。

- ⚡ **文件树两处性能放大收敛：折叠链预加载 + 宿主逐子目录探测**（逐条核查结论与「按用户决定不做」的清单见 [docs/plans/2026-10-13-file-tree-perf-fold-preload-and-probe-budget.md](docs/plans/2026-10-13-file-tree-perf-fold-preload-and-probe-budget.md)）：① **折叠链的预加载与渲染现在共用同一个 32 链上限**——`compactLoadTargets` 此前扫描**所有已加载层**，而渲染侧 `compactChain` 在 `MAX_COMPACT_DEPTH` 就停手，于是渲染收在 32 节、预加载仍继续请求第 33、34… 节（每节一次串行 `fs.trees` POST 加一次全树 render，标签却不会再变长）；现改为从渲染根（`cwd` + 展开集）沿**同一条** `compactChain` 下行，上限自然继承。顺带订正了「安全上限，健康缓存下永不触及」这处不准确注释：合法的深单子目录链（`src/main/java/com/...` 这类）真会触及，循环守卫是 `compactChain` 的 `visited` 而不是这个常量。② **`fs.trees` 整批共享一个探测预算**——新增 `PROBE_BUDGET` / `ProbeGate` / `createProbeGate`，`listDirectory` 增加可选 `gate` 参数（只在真实文件系统探测外层取槽，**缓存命中的层一次都不花**），路由每请求建一个 gate 并传给它的所有层：此前一个批次最多 64 条路径 × 每层 32 路探测可**同开约 2048 个 `opendir`**，冷挂载一棵宽目录树就是一次 syscall 风暴。单层与 `fs.tree` 单路径行为逐字不变（gate 缺省即原并发）。**明确未做**：文件树**不引入虚拟化**（memo 边界 + 每层 1000 行上限 + `truncated` 提示已够，用户判断当前性能无问题）、**watch 上限不加用户提示也不加全局句柄**（无法 watch 的机器本就存在，VS Code 同样不提示）、不改 `DirRow` 的 chain identity。
  - 🧪 测试：新增 `tests/fs-tree-probe-gate.spec.ts`（gate 在飞上界、排队任务抛错后释放且保持 FIFO、`limit<1` 夹紧；`listDirectory` 每个目录探测恰花一个槽位、缓存命中零开销；三层共享一个 gate 合计 9 次）；`tests/file-tree-compact.spec.ts` 与 `tests/file-tree-compact-fold.spec.tsx` 新增「到渲染上限即停」（把实现回退到旧扫描，两条当场红：预加载会一路问到链尾）；`tests/smoke.spec.ts` 新增路由级断言「一次 `fs.trees` 只建一个 gate」（`vi.mock` 包一层计数，其余导出保持真实）。

- 🐞 **文件树的「加载中」占位不再把子树永久卡死**：`loadLevels` 对非强制加载会先写一个空 `{}` 占位（渲染即 Loading 行），而应答被世代守卫**丢弃**时（刷新 tick / 排除列表变化 / 卸载都会 bump 世代）那个占位没人回收——之后任何加载都把「缓存里有条目」当成已加载（空占位也算命中，注释里写明是为了避免重复请求），于是这一层再也不会被重新请求，**子树停在 Loading 行直到下一次强制刷新或重挂**。现在占位的**所有权跟着请求走**（`pendingRef`：path → 写下它的世代）：应答被丢弃时只回收**本次调用仍持有、且仍是空占位**的层（已有列表或错误的一律不动——丢弃的应答不得清空屏上的行），并**补发一次**该批请求，让丢弃自愈而不是等下一个 tick。
  - 🧪 测试：`tests/editor-host.spec.tsx` 新增「a listing dropped by a refresh tick does not strand the level on Loading…」（首答延迟 300 ms、tick 在飞行中使其失效、tick 触发的强制重列人为挂死）；去掉本修复该用例当场红并打印现场。

- 🖥️ **底部工作台可以同时开多个终端 Tab（[#927](https://github.com/omdsh-dev/DSH-better-sidebar/issues/927)，PR [#926](https://github.com/omdsh-dev/DSH-better-sidebar/pull/926)）**：`terminal-bottom` 去掉 `single: true` 改为提供 `createTab`——每开一个 mint 一个 `terminal-bottom:<uuid>` 的 id，并在 `meta.terminalInstance` 里记下自己的实例；宿主侧的出现键与内容身份都带上它（`dsh-better-sidebar:terminal-bottom:<instance>[#run]`），于是两个 tab **各自一个 shell**、刷新后各回各的进程，关掉一个只结束它自己那条。**旧 tab（`meta` 里没有 `terminalInstance`）读出来仍是 `undefined`，身份与改造前逐字节相同**，恢复绑定不丢。**维护者收尾**：`nextTerminalMeta()` 必须把实例一起带过去——`patchTab` 是**整份替换 `meta`**，只回 `terminalRun` 会让「新建终端」之后的 tab 掉回旧命名空间，于是两个都换过进程的 tab 撞在同一个 `…terminal-bottom#1` 上、被宿主（按 `(sessionId, key)` 记忆一个 model）发成**同一个 shell**。设计文档 `docs/plans/2026-10-05-bottom-terminal-tab.md` 的「一个终端」限制随之标注放开。
  - 🧪 测试：`tests/terminal-tab.spec.tsx` +3（实例随「新建终端」保留、旧 tab 不长出实例；两个实例各自 `#1` 不撞、且都不等于旧的裸 `#1`；两个实例渲染出两个宿主终端与两条不同的 `(session,key,contentId)`），描述符关闭钩子补一条「带实例的 tab 只结束自己的终端」。判别性：把 `nextTerminalMeta` 退回只回 `terminalRun`，前两条当场红。（贡献者 PR [#926](https://github.com/omdsh-dev/DSH-better-sidebar/pull/926) @eleven-lings）

- 💬 **侧边对话补齐到接近原生：实时推送 + 排队可见 + per-thread 模型选择 + 底栏重构**（PR [#925](https://github.com/omdsh-dev/DSH-better-sidebar/pull/925)；设计、真机证据与「哪些做不到」的清单见 [docs/plans/2026-10-12-sidechat-native-surface.md](docs/plans/2026-10-12-sidechat-native-surface.md)）：
  - **实时推送**：新增 `/sidebar/ws/sidechat`（`src/sidechat-push.ts`，客户端 `src/client/use-sidechat-push.ts`）。宿主把 `session/event`（60 ms 去抖）与 `agent/assistant-stream`（250 ms 去抖）压成**纯失效帧** `{threadId}`——不带事件体、客户端收到才带 `afterSeq` 增量重拉，协议面最小、单一事实源、断线自愈；每 socket 最多观察 64 个线程，空闲时**零帧**，重连指数退避 1→15 s，轮询降级为 15 s 兜底。
  - **排队可见**：`sidechat.events` 增返 `pending`（`agent.inbox.nextStep/nextTurn` 投影，按 claim 顺序），队列在底栏可见；`sidechat.dequeue` 可按 id 撤一条、不带 id 清空整队。注入门控同时看 `boundaryDelivered` 与 `boundaryPending`——否则「首问还没被 claim 就连发第二条」会注入第二对 boundary + question。
  - **per-thread 模型选择**：宿主对 `origin:'subagent'` 会话**显式禁用**自带选择器（`modelDirectories.assertAvailable`），`sessionController.selectModel` 也被 subagent fence 挡住，所以插件自建两条路由——`sidechat.models`（直通 `sessionController.modelCatalog()`，缺服务即 `available:false`，此时 UI 只提供「继承主对话」）与 `sidechat.model`（`ctx.get('llm').resolveCallConfig` 归一化后**同时**落 `session.append('model/selection')` 与 `installModelSelection(agent.ctx, ref)`，否则控制器缓存的 per-agent selection 永不回读投影；resume 后按日志里的有效选择重装）。
  - **幽灵输入改为精确清扫**：冷恢复（`sidechat.prompt` → `agents.resume`）此前没有 create 路径那道 `inbox.clear()` 围栏。现在改为 `dropInheritedGhosts`——只折**继承前缀**得到幽灵 id 集合，再逐个 `agent.inbox.remove(id)`，精确且幂等，不会误杀「用户在线程里排队、宿主重启后尚未领取」的合法输入。同时确认幽灵的来源比原先记录的更宽：父会话 mid-turn 且工具有未返回调用时，种子被截断在 `turn/start` **之前**，而 inbox 的领取 splice 发生在 `turn/start` **之后**，所以父会话本轮开头已领取的输入在种子折叠里仍是 pending。
  - 🧪 测试：新增 `tests/sidechat-push.spec.ts`、`tests/use-sidechat-push.spec.ts`、`tests/sidechat-transcript.spec.ts`；`tests/sidechat-core.spec.ts` / `tests/sidechat-routes.spec.ts` / `tests/sidechat-view.spec.tsx` 大幅增补（含真实 `Session.create` + 真实 `SessionProjectionRegistry` 的种子验证）；挂载 lane 的 sidechat 宿主路由烟测同步。


- 🛡 **三处静默数据问题**（[#898](https://github.com/omdsh-dev/DSH-better-sidebar/issues/898) / [#899](https://github.com/omdsh-dev/DSH-better-sidebar/issues/899) / [#900](https://github.com/omdsh-dev/DSH-better-sidebar/issues/900)）：① 编辑器草稿守卫的记账键从**裸 tab id** 改成 **`会话::tab id`**——原生右栏每个会话的 id 都从 `tab1` 重新计数、底部工作台对同一路径在各会话复用 `editor:<path>`，两套身份原先挤在同一个键上，**另一个会话打开编辑器就会把本会话的草稿记录一并删掉**（刷新时静默丢失）；② 面包屑折叠行（`a/b/c` 压成一行）的重命名此前提交的是**链头**目录、与预填名不一致——不改字直接回车等于把父目录改名，现在落到链尾；③ 无 BOM 的 16 位小端数据（低幅采样表 / 未压缩音频数据段这类）不再被判成 UTF-16 文本打开、保存后整份改写（奇数长度还会丢尾字节）：新的文本闸门要求 ≥90% 的单元是合法文本单元。同批还带了 dev 新增代码的一轮去重（内部导出 `runGitRaw` / `bottomTerminalKey` / `formatModelRoute` / `dirtyCountForSession` 收敛，仓内调用点同批改完）。（贡献者 PR [#901](https://github.com/omdsh-dev/DSH-better-sidebar/pull/901) @UNscientific-9）
  - 🧪 测试：`tests/editor-unsaved-guard.spec.tsx`（跨会话草稿：第二个会话挂同一个原生 id，既不能清掉、也不能确认掉第一个会话的草稿）、`tests/file-tree-compact-fold.spec.tsx`（折叠行重命名断言落到链尾：`/tmp/a/b/c` → `renamed`）、`tests/text-encoding.spec.ts`（uint16LE 采样表 / WAV `data` 段 / 奇数长度判二进制，真 UTF-16LE/BE 仍是文本）。

- 🧷 **文件的重命名 / 删除现在作用于两个承载面的页签（[#915](https://github.com/omdsh-dev/DSH-better-sidebar/issues/915)）**：改名 / 删除后的页签调解此前**只遍历插件自己的底部工作台**（`pathTabsOf` 走 `state.bottomSplits`），而当前架构下文件**默认开在 DSH 原生右侧栏**——原生承载面一挂上，`service.openTab` 就直接走 native、**从不写 store**，那些页签因此从不参与调解。后果是数据面的：把开在右侧栏的文件改名，页签仍绑着旧路径，**下一次保存用 `mkdir -p` 把改名掉的文件重建出来**（磁盘上新旧两份、新名字那份是旧内容，界面还报「已保存」）；删掉文件，页签仍在、保存把它复活，而且**连「有未保存改动，确定关吗」都不弹**。现在两个页签空间一起遍历：原生一侧由 `src/client/native/tab-adapter.tsx` 的 `NativeTabRecords.pathTabs()` 按路径枚举（原生 id **每会话各自计数**、多会话同号并存，所以每条都带上**自己的 seat 会话**与内容会话的 `cwd`），经 `SidebarSurface.pathTabs?()` 由承载面交回 service——与 `tabTypeOf?` 同一条缝，插件不再另持一份承载面句柄。策略同时补齐三处：**目录改名按子树搬移**（此前只做精确匹配，改了目录名之后 `dir/a.ts` 整条漏掉，而删除那条早就是子树口径，两条现在统一走 `isWithinWorkspace` + `relativeTo`）、**改名不再重载文档**（`path` 变化原本会触发编辑器重载，而改名并没有改字节——重载等于白丢只活在编辑器实例里的草稿；现在这次移动经 `markRetargetedPath` / `consumeRetargetedPath` 交给编辑器**认领**，文档与草稿都留着、下一次保存直接落到新名字，没有这个标记的 `path` 变化（真实切换文件）照旧加载；认领检查排在清空工具栏状态**之前**，否则会把「有未保存改动」的标记以及关闭前的确认一起清掉）、**删除照旧先走草稿确认**，拒绝即保留，关闭时带上该页签自己的会话。另有一处 **导航门控**：原生承载面每次渲染都会**重投同一次导航**，原来无条件按地址改 `path`，于是插件侧的改址会被下一次渲染当渲染垃圾丢掉——现在 `path` 与 `meta` 同闸门，**只被「尚未采纳的导航修订」覆盖**，真实导航（新修订）仍按地址改回。**聊天链接打开的页签也覆盖**：走地址的页签在工作区内是**相对拼写**（`src/a.ts`），而文件树给的是**绝对路径**，按原样比较会被整条判成「无关」——比较统一在按会话 `cwd` **解析后的绝对拼写**上进行，写回记录时写的是调用方给的新名（绝对拼写，即文件树那一侧的拼写），而改名标记里另存该页签自己的旧拼写、由它自己认领（`movedPath` 的相等判断交给 `relativeTo` 的 `.`，原先的字符串相等在 `E:/a` 与 `E:\a` 混拼时会漏出一个 `新名/.`）。**改名后的关闭确认按内容会话记账**：草稿注册表的键是 `sessionId::tabId`，而原生页签的座位会话与内容会话可达地不同（编辑器由文件地址解析出的 scope 驱动），所以调解把**内容会话**（`scopeSessionId`）而不是座位 id 传给 `confirmDiscardDraft`——传座位时只要两者不同就会查不到草稿、静默放行、把未保存改动丢掉（这正是 #901 修的那一类）。净效果：改动的 5 个源文件是 `src/client/tree-mutations.ts`（新增 `pathTabKey` / `consumeRetargetedPath` / `clearRetargetedPath`）、`src/client/EditorHost.tsx`（认领这次移动）、`src/client/native/tab-adapter.tsx`（`pathTabs()` 枚举 + 导航门控）、`src/client/service.ts`（`NativePathTab` / `SidebarSurface.pathTabs?()`，以及**只在内部使用的 `BetterSidebarService.nativePathTabs()`**——原生枚举**没有**当成消费 API 宣传：它带 `@internal`，而 `SidebarSurface` 的成员本就不在接入指南的公开方法表里）、`src/client/native/surface.ts`（把枚举转交给 service）。（贡献者 PR [#912](https://github.com/omdsh-dev/DSH-better-sidebar/pull/912) @UNscientific-9）
  - 🧪 测试：`tests/editor-unsaved-guard.spec.tsx` 新增 `tree rename/delete reconciliation` 一组 7 例（真实 service + 真实原生承载面 + 记录仪控制器：文件改名改址 / **聊天链接的相对拼写**也改址 / **两个 seat 同号 id 的改名标记互不干扰** / **改名不重读文件且草稿仍在**（断言 `fsRead` 调用数不变 + 脏标记仍在）/ **目录改名按子树改道两个空间** / 删除文件时脏页签**先问** / 目录删除连子树一起关）；`tests/native-surface.spec.ts` 新增 `native records: path enumeration and the navigation gate` 一组 2 例（枚举只含带路径的记录并跨会话 / **插件侧改址扛得住同一导航修订的重投**，新修订仍按地址改回）。（不再包含已废弃的 `tests/tree-mutations.spec.ts`——那是被取代的 PR #917 的新增面，#912 把用例并进了上面两个既有文件。）

- 🔁 **引用行号的四处收尾（[#826](https://github.com/omdsh-dev/DSH-better-sidebar/issues/826) 后续）**：上一批把行号接进了编辑器，真机手测与代码审计在这条路上又抓到四类问题，一并收掉。
  - **跳转后回不到预览**：`line` 的「已消费」记忆原本在 **viewer 组件实例**里，而 `EditorHost` 每次 reload 都用 loading 行把 viewer 整个重建——重建出的实例 `mode` 回到 `preview`、记忆为空，于是同一条行号再次强制切编辑；**而「预览」按钮本身就会 reload**（#167 part B 的编辑→预览重载），所以读者点下去必然被切回去，页头刷新 / #855 自动刷新 / 预览态保存后的刷新同理。记忆改由**宿主**持有（它比 viewer 活得久）：viewer 落地后回调 `onLineConsumed()`，`EditorHost` 记住已消费的 `${path}#${line}` 并停止再下发（换文件清空、换行号自然重置）。公开面纯增量：`FileViewerProps.onLineConsumed?: () => void`。
  - **插件自绘的预览里点 `#L131` 根本不跳行**：`MarkdownDelegate.openFile(path, { line })` 收到的行号只被当成「这是行号不是标题锚点」的判据，随后在 `use-markdown-surface` → `openSidebarFile` → `openTab` 三跳里被丢掉（种子没有 `line` 字段、原生分支的 `surface.openResource` 也没传，而末跳 `src/client/native/surface.ts` 本来就支持）。现在补齐三跳，并新增 `lineOfHostFragment` 兜住只有 destination 的调用方（区间取起始行）；四处插件自绘 markdown（编辑器预览 / 侧边对话转录 / 文件变动阅读窗 / 任务窗口）从此与聊天正文行为一致：**跳到那一行 + 离开预览**。
  - **换文件会继承上一个文件的行号**：`updateTab` 的补丁只有 title/path/meta，合并模式在页头换文件、以及文件树里重命名打开的文件，都把上一个文件的行号留在记录里——新文件跳到旧行号，markdown 还被拉进编辑态（与 reload 那条同症状，触发点不同）。规则统一成「**改 path 就是一次新的打开**」，两个记录层（`patchTab` 与原生 `records.update`）都清掉瞬态行号；只改 title / meta 的补丁不动它。
  - **落地没有光标，还会被预览的阅读位置覆盖**：落地只 `dispatch({ selection })`，而 CodeMirror **只在获焦的编辑器里画光标**、零长度选择本身什么都不画——文件短时一页装得下又没有光标，读者无从判断落在哪。且「进入编辑态按预览滚动位置恢复」那条副作用**声明在落地之后**，同一次提交里会把选择与滚动重新写回读者刚才预览的位置：先在预览里滚动、再点带行号的引用，跳转被静默抹掉。现在行号引用这条路上 `view.focus()`（普通打开不动读者焦点，他可能正从聊天输入框点链接），并在落地前清空 `previewSyncRef`。
  - 🧪 测试：新增 `tests/editor-line-nav-mode.spec.tsx`（4 例，**真 `TextEditor` 过真 `EditorHost`**：落地后能切回预览 / 页头刷新不回弹 / 同文件新行号仍落地 / 换文件不继承行号），`tests/text-editor-line-jump.spec.tsx` +6（落地获焦 / 普通打开不抢焦点 / markdown 翻转后仍获焦 / 消费契约两例 / 预览位置覆盖），`tests/markdown-surface.spec.tsx` +2（真实宿主 `MarkdownText` 下点 `#L42` 与 `#L20-L25` 进记录、标题锚点仍只走 parked 片段），`tests/native-tab-line.spec.ts` +2（换 path 清行号 / 只改 title 保留），`tests/markdown-navigation.spec.ts` +1（`lineOfHostFragment`），`tests/file-open-claim.spec.ts` +1（种子透传与「不传就不带这个键」）。判别性：去掉 `previewSyncRef` 清空 → 预览覆盖用例红（期望第 3 行的 offset 8、实得按比例算出的 14）；去掉两个记录层的清行号 → 对应两条红。（回归报告 [#914](https://github.com/omdsh-dev/DSH-better-sidebar/issues/914)；贡献者 PR [#916](https://github.com/omdsh-dev/DSH-better-sidebar/pull/916) @yanzhaohui1999）

- 💾 **带基线保存时目标已不存在判冲突（[#911](https://github.com/omdsh-dev/DSH-better-sidebar/pull/911)）**：文件读进来之后被删掉或改名走，此前会当成「没有基线可比」直接写回，`mkdir -p` 于是把用户刚删掉的文件（连同父目录）**无提示重建出来**，界面还报「已保存」。数字基线只可能来自一次成功的读取，所以「读不到」是冲突而不是新建意图——现在同样回 409 `fs-conflict`，文案分成「已不存在」与「已在磁盘上被改过」两种；新建走 `fs.createFile`、上传走上传路径，都不受影响。（贡献者 PR [#911](https://github.com/omdsh-dev/DSH-better-sidebar/pull/911) @UNscientific-9）
  - 🧪 测试：`tests/fs-write-route.spec.ts` +2（删文件后保存 → 409 且文件不复活、无临时残留；父目录被删 → 409 且目录不重建）。

- 🧭 **改动块内以 `---` / `+++` 开头的正文不再被当成文件头（[#910](https://github.com/omdsh-dev/DSH-better-sidebar/pull/910)）**：删掉一行以 `-- ` 开头的源码（SQL / Lua / Haskell 注释、文档里的命令行参数行）在 git diff 里就是 `--- …`，与文件头分隔行**逐字节同形**——解析器据此把该文件**从这一行往后的改动整段丢掉**，而且不报错。现在两条头部分支只在**尚未进入 hunk** 时生效，并补了「真文件头跟在 hunk 之后仍能解析」的反证用例。（贡献者 PR [#910](https://github.com/omdsh-dev/DSH-better-sidebar/pull/910) @UNscientific-9）
  - 🧪 测试：`tests/diff-rows.spec.ts` 3 例（删除的 `-- foo` 留在 hunk 内、新增的 `++ i;` 不改文件名、真文件头仍能开场）。

- 📜 **超大文件的预览改成 VS Code 那种追加式滚动**：第一版做的是「上一页/下一页」的显式翻页（新页替换当前页），现在改为**滚到底自动取下一页并拼接**——读者读过的内容不会被抽走，行号跨页连续，「加载全部」就是一路追加到 EOF（必须串行：每一页的 `offset` 就是上一页响应的 `nextOffset`）。超限提示条最右侧新增「加载全部」按钮，加载中显示已读字节进度，到 EOF 后自动置灰。

  配套的**行数上限**（`MAX_PREVIEW_ROWS = 50_000`）是这里唯一 VS Code 不需要、而本插件必须有的东西：它的 `TextModel` 与视图都做了虚拟化，所以模型里塞进一个 GB、DOM 仍然很小；本插件渲染的是真实元素。到顶后停止追加并明确提示改用下载——看得见的天花板胜过卡死的标签页，且这个数远高于任何人在侧栏里真会读的日志（6 MB 参考日志约 3.5 万条记录）。上限由读取 hook 持有而不是视图按**已渲染**行数判断：`loadAll` 在 `await` 循环里推进时 React 尚未重渲染，读渲染态的数字会滞后好几页把上限冲过去（新 spec 直接抓到：worker 十秒内 OOM）。


> 📦 **上传、下载、HTML 预览与打包全部改为流式传输，不再有大小限制。** 三个部署限额键 `readLimit` / `mediaLimit` / `uploadLimit` 随之删除（旧 profile 里残留的值会被当作未知键静默忽略，无需迁移）；`listLimit` 保留。

- ⚡ **下载不再有 20 MB 上限，宿主内存不再随文件增长**：`/sidebar/file` 与 `/sidebar/html` 从「整份 `readFile` → `res.end(buffer)`」改为 `createReadStream` + `pipeline`。关键在**写响应头的时机**——先等流的 `open` 事件再 `writeHead`，所以文件读不到（ENOENT/EACCES/目录）仍然回插件的 JSON 错误信封，而不是一个 200 加空体；提交之后再失败（文件被换掉、客户端断开）就 `destroy()` 掉连接，并给 `writeJson` 加了 `headersSent` 早退守卫，避免路由的 catch 块在已提交的响应上抛 `ERR_HTTP_HEADERS_SENT` 把「下载被截断」升级成「请求崩溃」。判别性用例见 `tests/file-stream-route.spec.ts`（21 MiB 真 `node:http` 下发、中途断开存活、不可读路径仍是 4xx 信封）。

- ⚡ **上传的两道 128 MB 闸门删除**：上传本就已经端到端流式（`for await (chunk of req)` → 临时文件 → 原子 rename），挡路的只是客户端的 `MAX_UPLOAD_BYTES` 预检与宿主的逐块 `limit` 检查，两者一并去掉；流式核心、失败清理、不留残file的保证一字未改。

- ⚡ **打包改由系统命令完成，不再自己写 ZIP**：删除手写的 300 行 ZIP writer（`src/zip.ts`，连同 `ZIP_MAX_BYTES` / `ZIP_MAX_ENTRIES` 两道上限），改为探测并调用系统的 `zip`（恒带 `-y`，否则会**跟随**符号链接、一个 `a -> .` 的自指环会一直递归）或 `tar`（Windows 10 1803+ 自带 `bsdtar` 而没有 `zip`）。压缩包的 stdout 直接写进 OS 临时目录，**从不整包进内存**，下载时流式下发、流结束后删除。`archive.status` 的 `done/total` 逐条目进度随之消失（子进程不报），状态收缩为 `{ state, bytes }`；工具都不存在时 `archive.build` 立刻回新的 wire 错误码 **`unavailable`**，界面显示一句可操作的提示。客户端的下载也从 `fetch → blob` 改回普通 `<a download>` 直链——Blob 会把整包放进标签页内存，正好抵消宿主侧的改造。

- ⚡ **编辑器保存拆掉 1 MiB 的墙**：`fs.write` 原走 JSON，而 `/sidebar/api` 的请求体上限是 1 MiB，所以「能打开的文件存不回去」。保存改为 `POST /sidebar/write` 的 raw 路由（**文档即请求体**），编码与行尾还原逻辑（#523 / #871 的两条保证）原样保留并由 `tests/fs-write-route.spec.ts` 继续钉住，另加一条「远超旧上限的一次保存」。

- 🧾 **超大文件从「截断成只读」改为「只读分页预览」**：`fs.read` 从「全读或截断」变成三态（`text` / `binary` / **`too-large`**）。超过编辑上限（5 MiB）的文本文件不再回半份文档，而是只带 4 KiB 嗅探头的 `too-large`，客户端据此渲染**分页只读预览**（等宽行列表，日志查看器形态）并提供下载出口；超过该大小的**二进制**走原来的 media 路径，行为完全不变。`FileViewerProps.truncated` 与 `truncation` 文案键一并删除——「拿到半份文档但看起来能编辑」这个状态本身就是 #732 的成因。新 `fs.readPage` 按字节窗口分页，窗口回退到最后一个换行，所以一页是整数行；超长单行原样返回而不是空页（否则「下一页」会停在一个永不前进的偏移上）。

- 🔧 **`.jsonl` 预览不再谎报「文件过大」**：预览态的 JSONL（小于编辑上限）走的是同一套分页记录视图，但顶部那段「文件过大，仅提供分页预览」对它是一句谎话——**阈值决定提示，不是组件决定**。`LargeFileView` 现在自己按 `MAX_EDITABLE_BYTES` 判断，一个 2 KB 的记录文件不再顶着超限提示条。

- 🆕 **`.jsonl` / `.ndjson` 有原生支持了**：此前它们既没有语法高亮（`lang.ts` 无映射 → 纯白文本），也不能简单地映射到 `json()`——`@lezer/json` 的文法只接受一个顶层值，实测 400 条记录的文件会解析出 **402 个错误节点**。现在有一个手写的逐行 JSON 词法分析器（一行一次、不携带跨行状态、未闭合字符串直接标错），新增第 4 个内置 viewer `jsonl`：**预览**是每条记录一张可折叠卡片（默认折叠成一行摘要，点开用宿主的 `JsonTree`），**编辑**是原样可保存的 CodeMirror，由预览/编辑开关切换。行引用（`a.jsonl#L131`）仍会先切到编辑档再落行。

- 🎨 **修掉「错误标记看不见」**：`tags.invalid` 在深浅两种配色下都是 `#ffffff` —— 在浅色主题里就是白底白字。它是 JSON/JSONL 语法错误落到的 token，读者本该能看出哪段没解析；现改为红色波浪下划线。

- 🔧 **`stat` 失败从 500 变 400**：两条字节路由原先让 `stat` 的原始 rejection 逃成「internal」500，读起来像插件故障；不可读的用户路径是 400。

- 🔧 **分页读取的编码一致性（一处只有真机才会发现的回归）**：第一版锁死了第一页嗅探到的编码，于是「长 ASCII 前缀 + GBK 正文」的文件第一页判成 UTF-8 后，后半段 GBK 字节被按 UTF-8 解成乱码——而一次性全读是能正确解出来的。现在**只锁宽字符编码**（UTF-16/UTF-32 是文件属性，一页恰好没有 NUL 不能重新裁决），字节序编码逐页各自嗅探（纯 ASCII 页在两种编码下解出来是同一个字符串）。这在分页按行对齐的前提下是安全的：`0x0A` 既不能是 UTF-8 的续字节，也不能是 GBK 的尾字节。双向用例见 `tests/fs-read-page.spec.ts`。

- 🧪 新守护：`tests/file-stream-route.spec.ts`、`tests/fs-read-page.spec.ts`、`tests/jsonl.spec.ts`、`tests/jsonl-language.spec.ts`、`tests/archive-tools.spec.ts`、`tests/archive.spec.ts`、`tests/editor-large-file.spec.tsx`（超限只读预览 + 可编辑反证）。`tests/zip.spec.ts` 随 writer 一起重写为 `tests/archive.spec.ts`；唯一一条真二进制用例自探测、缺席即跳过（CI 上没有 `zip` 的 Windows runner 不会红）。

- 📖 设计过程、与 VS Code Web 的对照（含「VS Code 并不分页，它的模型是阈值 + 确认 + 关闭 tokenization」这一条纠错）以及实施偏差记录见 [docs/plans/2026-10-11-streaming-transfer-jsonl-preview.md](docs/plans/2026-10-11-streaming-transfer-jsonl-preview.md)。

- 🃏 **任务卡小条只说原生状态**：运行中小条不再是「● 运行中 正在读取文件」这样把状态念两遍，而是**活动行取代状态词**——`正在分析请求` / `正在读取文件 · main.ts` / `正在准备读取文件` / `正在运行命令 · npm run build` 等措辞全部来自宿主 `chat` 命名空间，与主对话逐字一致；已结算小条同理（只留 `已读取文件、执行了命令`，不重复「已完成」）。**`空闲` 与 `出错` 保留状态词**（「待命」「失败」不被任何活动措辞蕴含），**完全没有活动数据时回退状态词**，小条永不空着。状态点、执行扫光与折叠 chevron 不变，小条仍是 22px——画布几何与卡片高度预算零改动。
- 🧩 **主代理卡片接上自己的实时数据**：`subagents.live` 路由一直把拓扑根的 fold 结果放在 `live[rootSessionId]`，而模型从未把它挂到根节点上——于是**主代理卡片的状态文本恒为 thinking 兜底**（「正在分析请求」），与主会话在做什么无关。现在根卡显示真实状态，树模式根行的实时行也从恒定的「思考中…」变成真实活动。
- 🔎 **节点详情浮窗的活动行移到标题下方**：那行原来在键值格里（`最近活动 ｜ 值`），右对齐的值列在 280px 里被省略，标签又占掉三分之一宽；现在它是标题下的一行 10px 小字（宿主措辞），实时文本尾行紧接其下并夹到两行。**没有活动数据就不渲染这一块**——此前每个节点浮窗都会显示「最近活动：正在分析请求」，已结算节点也不例外。词条 `tasksNodeActivity` 随这一行从 20 份词典删除。
- 🗂 **聚合卡改为「按组展开」**：点一个聚合卡只展开**该组**（`fold:<parentId>` / `fold:<parentId>:idle`），兄弟组、页级折叠与手工折叠都不受影响——此前一次点击会清空手工折叠集并关掉全局规则，等于**点一个全开**。控制条按钮仍是页级展开/折叠，且**收起时清掉按组展开**（全局收起必须真的收起）；树里的聚合行同一语义，行内副文案固定为「展开」（该行只在折叠态存在）。
- 🔢 **聚合卡不再两处写计数**：待命组的徽标此前印的是**字面量字母 N**（`tasksFoldIdleGroup` 在 20 份词典里都是 `'N waiting' / 'N 个待命'`，没有 `{count}` 插值）——现在插值出真实计数，小条只保留`出错 N` 尾注与展开箭头；完整 tally 仍是卡片的 `aria-label` 与 tooltip。
- 🎨 **树模式实时行的图标按活动类别取**：`tool-icons.tsx`（工具名映射，只有一处写死的调用）换成 `activity-icons.tsx` 的 `activityGlyph(kind)`——读文件 / 搜索 / 编辑 / 命令 / 网页 / 子代理 / 计划 / 提问 / 通用工具各用自己的宿主图标，尚未派发时是思考图标；`Record<ProcessActivity, …>` 让上游新增类别编译失败而不是静默兜底。
- 🧪 测试：`tests/tasks-page.spec.tsx` 新增一个 `FakeChatLocale`（挂宿主 `chat` 命名空间，否则只能断言到 fallback 的 detail）并补 5 条（原生状态取代状态词、无数据回退、根卡真实状态、浮窗活动块位置与「无数据不渲染」、一次只开一组＋全局收起折回、徽标真实计数）；`tests/tasks-model.spec.ts` 补 4 条（按组展开的双向隔离、组 id、`expandedGroups` 盖过残留手工折叠、根节点带 live）；新增 `tests/activity-icons.spec.ts`（类别全覆盖 + 读/命令/搜索/网页互不同型 + `undefined` 走思考图标）。[设计文档](docs/plans/2026-10-11-tasks-status-and-group-fold.md)。

- 🔌 **预览插件目录收录音频预览插件**：[`@huanlin/dsh-plugin-better-sidebar-plugin-audio`](https://github.com/HuanLinOTO/dsh-plugin-better-sidebar-plugin-audio)——设置页「添加插件」弹窗的预览插件目录里可一键复制安装命令（20 份词典同步 `pluginAudioName` / `pluginAudioDesc`，条目写进 `tests/plugin-list.spec.ts` 的目录断言，README 的预览插件表格 3 → 4）。（贡献者 PR [#881](https://github.com/omdsh-dev/DSH-better-sidebar/pull/881) @HuanLinOTO）

### v0.25.0

> 📦 **支持线前移：仅适配 DSH `0.2.0-rc.2+`**（peer 下限 `^0.2.0-rc.2`，CI 与挂载 lane 钉 `@deepseek-ai/dsh@0.2.0-rc.2`）。DSH 的 npm `latest` 现在正是 **0.2.0-rc.2**（不再停在 0.1.7-rc.2），本版就钉在它上面。**0.2.0-rc.1 及更早（含 0.1.7 线）请固定 v0.24.1**——`^0.2.0-rc.2` 对 rc.1 判定为 false，会被宿主的启动兼容性预检整行静默禁用；0.1.7 线的最后支持版是 v0.22.1。本次前移是一次纯声明与钉版变更：0.2.0-rc.2 对本插件消费的宿主面仍是纯增量，运行时零改动。

> 🙏 **本版包含以下贡献者的工作**（按合并先后；括号内为其 PR 带来的能力）：
> [@NolanHo](https://github.com/NolanHo)（#880 搜索框粘贴路径直开 + 噪声目录名单、#884 子进程输出偶发清空）、
> [@yanzhaohui1999](https://github.com/yanzhaohui1999)（#865 文件引用落到那一行、#828 行号后缀切分）、
> [@finley08](https://github.com/finley08)（#890 编辑器显现后重新测量、#859 桌面壳 HTTP 走页面基址、#832 新建文件）、
> [@ZinChl](https://github.com/ZinChl)（#806 目录命中点击、#809 打包状态按会话、#811 树批量拆分、#813 重启后的子代理、#814 任务折叠守卫）、
> [@graydovee](https://github.com/graydovee)（#807 空白会话的底部入口）、
> [@btsd321](https://github.com/btsd321)（#818 tab 条右侧动作）、
> [@ZhangFengshun](https://github.com/ZhangFengshun)（#641 宿主加载不带会话日志偏移）、
> [@PerryLink](https://github.com/PerryLink)（#843 目录条目清理）、
> [@UNscientific-9](https://github.com/UNscientific-9)（#842 checkout 的 `--end-of-options`、#645 引用胶囊）、
> [@lpf20200901](https://github.com/lpf20200901)（#821 插件目录 memory-delta）、
> [@dat-lequoc](https://github.com/dat-lequoc)（#837 编辑器可见性重测量）、
> [@lhh010](https://github.com/lhh010)（#823 插件目录 file-trace）、
> [@MengJiapeng](https://github.com/MengJiapeng)（#803 多仓库 git 历史）、
> [@zhanghunuaa](https://github.com/zhanghunuaa)（#802 文件树跟随活动 worktree）、
> [@mengge237](https://github.com/mengge237)（#817 自动激活保留已开页）、
> [@Waser750](https://github.com/Waser750)（#840 侧边对话归档线程）、
> [@suiyideali](https://github.com/suiyideali)（#587 编辑器内查找）、
> [@wang-kaopu](https://github.com/wang-kaopu)（#612 WSL 外部打开、#523 非 UTF-8 编码、#566/#565/#521 Windows 路径）、
> [@nyantused-cpun](https://github.com/nyantused-cpun)（#600 编辑器草稿保护）、
> [@bulingbuling688](https://github.com/bulingbuling688)（#574 工作区提及）、
> [@ingeb0rga](https://github.com/ingeb0rga)（#845 IME 229 守卫）、
> [@shyuan-hub](https://github.com/shyuan-hub)（#264 面包屑折叠与排除模式，方向）、
> [@rijiu915](https://github.com/rijiu915)（#363 Markdown 跨文件锚点，方向）。
> 谢谢每一位！


- 🧷 **右侧面板展开时不再显示底部入口**：宿主右上角在那种状态下是它自己的一簇控件（Split / Fullscreen / Collapse right sidebar），插件的「展开底部面板」挤进去只会跟它们打架 —— 现在右侧栏一展开，头部入口与空白会话的备用入口都退场，收起后重新出现。这条规则把「展开态该把入口摆在哪儿」整个问题去掉了，让位逻辑只需服务收起态（那里宿主的角落只有一个按钮）。**判据必须按「可见」而不是「在不在 DOM 里」**：实测宿主把两个角落控件都留在文档里（落屏时 `data-sidebar-right-expand` 与 `data-sidebar-right-toggle` 各 1 个、而面板已经展开），只查属性会一直读成「没展开」、按钮照旧冒出来。判别性用例见 `tests/dock-fallback.spec.tsx`（造一个可见的 Collapse 控件，还原门即红）。

- 🧷 **再修一处同源的碰撞：右侧栏打开时，空白会话的底部入口压在宿主「收起右侧栏」上**。备用入口是按宿主**角落控件**的 rect 左移 8+28px 定位的，但那只认控件**关闭形态**的属性 `data-sidebar-right-expand`——右侧栏**打开**时这个属性整个消失、同一个座位换成 `data-sidebar-right-toggle`，于是定位落到视口兜底坐标（`innerWidth - 44`），而那里正是宿主自己的角落按钮群。实测 2200px 视口、右侧栏打开时：入口落在 `2156..2184`，与宿主「Collapse right sidebar」（`2166..2194`）**重叠 18px**、并切到「Fullscreen」2px——与用户截图逐字一致。现在锚点同时认两种形态，**并且让位不再是一个固定偏移**——宿主的角落控件是肩并肩一簇（打开态实测 `Split@2094 / Fullscreen@2130 / Collapse@2166`，各 28px、间隔 8px），只往左挪 36px 会精确落在**下一个**按钮上（实测压住 Fullscreen 28x28px），所以改为逐个槽位左移直到与**任何**宿主按钮都不相交。真机复测（2200px 视口）：关闭态入口 `2124..2152`、宿主 `Open right sidebar@2160`，打开态入口让到 `2058..2086`、整簇从 `2094` 起——**两种状态都零重叠**。**占位判定改用命中测试**：早先按 `button, [role="button"]` 筛「谁占着这一格」，而右侧栏的**页签芯片**不是这两者——页签一多，让位就停在芯片上（用户报的「tab 多的时候位置也错误」）。现在用 `document.elementsFromPoint` 直接问页面「这一格下面有什么」：**不透明的小控件**（≤300px 宽，含页签芯片）算占位，整行的背景板（会话头 titleRow、面板 tabStrip、面板本体）不算；并且沿水平方向采 **5 个点**——只测中心点会漏掉「中心空着、右缘却压着邻居」的情况（实测这样压住 Split/Fullscreen）。让位步长同时收到 4px。判别性用例见 `tests/dock-fallback.spec.tsx`（还原锚点即红 `expected '980px' to be '464px'`；关掉让位步进即红 `expected '464px' to be '428px'`）。

- 🧷 **修掉「展开底部面板」按钮在会话头与备用入口之间叠成两个**：blank 会话里宿主不渲染会话头，插件的会话头入口随之不可达，于是空白会话专用入口以 `position: fixed` 贴到宿主「Open right sidebar」按钮左侧（#698 / #623）。但**相位判定不足以互斥**——相位是每 1s 轮询来的，而会话头入口由宿主自行决定何时渲染，两者之间必然存在窗口（相位读取失败时还会按「非 blank」降级，一个从未成功读到的会话可能一直停在 blank）；而两套入口在版面上**就是同一个位置**，同时在场即精确重叠成一团。现在除相位外再加一条与相位无关的兜底：**会话头那套入口只要真的在 DOM 里，备用入口就让位**，判别性用例见 `tests/dock-fallback.spec.tsx`（造出「相位说 blank + 会话头入口在场」的不一致状态，还原守卫即红）。最多 500ms 的让位延迟（与位置对齐同一节拍）。

- 🎯 **文件引用终于落到那一行（[#826](https://github.com/omdsh-dev/DSH-better-sidebar/issues/826) 第二半）**：第一半把 `path:131` 的行号从地址上切了下来、文件能打开了，但行号**被解析出来就扔掉**——点开停在第 1 行。现在两种写法合流到同一个字段：`#L131` 由宿主解析成 `navigation.params.line`，`path:131` 由插件在 `src/client/path-line.ts` 切出，都落到 `SidebarTab.line`，再经 `FileViewerProps.line` 交给 viewer；文本编辑器在**到达时定位一次**并给编辑器焦点（CodeMirror 只在获焦时画光标），越界行号钳到最后一行，区间（`:起-止`）只取起始行、列号丢弃（编辑器只有一处光标）。定位直接写 `view.scrollDOM.scrollTop` 而不是 `scrollIntoView`——后者会走遍每一层可滚动祖先，浏览器缩放时连 window 都算上、把整个侧栏拖上去。**`line` 是瞬态**：`sanitizePersistedTab` 的白名单不含它（与 `revealed` 同处理），链接可能是几天前写的，刷新后不该把读者拽回那一行。**markdown / html 收到行号会先强制切到编辑态再定位**——预览里没有源码行号可放，而它自己挂载时的滚动恢复（`useLayoutEffect`）会和跳转抢同一个 `scrollTop`；引用要的是源码，所以让源码先可见。**公开面纯增量**：`FileViewerProps.line?: number`（§5 已同步），第三方 viewer 忽略它即可。原地把 `a.ts:131` 切到 `a.ts` 时行号会被**清掉**（更新路径比的是当前值而不是「有没有传」），否则每次通知都会把读者弹回去；同一引用重复投递不重复跳，同一文件的新行号照跳。
  - 🧪 测试：`tests/native-tab-line.spec.ts`（6 例：记录铸造 / 宿主 `#L` 片段 / 普通打开不种子 / 新导航改行 / **裸路径清行** / 重复投递保住记录身份）、`tests/text-editor-line-jump.spec.tsx`（6 例：落到指定行 / 越界钳位 / 普通打开不跳 / **markdown 强制切出预览** / 无行号留在预览 / 只落一次），`tests/native-surface.spec.ts` 的 `fileParamsOf` 断言补上 `line` 并加区间与 `行:列` 两例。scroll 那一步刻意不断言（骑在两层嵌套 rAF 之后、且 jsdom 不排版），断言的是同一次 dispatch 的 selection anchor。（贡献者 PR [#865](https://github.com/omdsh-dev/DSH-better-sidebar/pull/865) @yanzhaohui1999）

- 🖥️ **桌面壳里插件路由不再满屏「Failed to fetch」**：HTTP 与 WebSocket 需要**不同**基址，而壳正是把两者拉开的地方——页面在 `dsh-app://app/`，注入的 `__DSH_TRANSPORT__.streamBaseUrl` 却是宿主的 `http://127.0.0.1:<port>`（另一个 origin）。壳的 `protocol.handle` 会把非静态的 `dsh-app://app/*` 路径**同源转发**给宿主，所以 HTTP 必须骑**页面基址**（`hostHttpBase()` → `document.baseURI`，反代目录前缀也带在里面，一套规则覆盖两种部署）；发到注入 origin 就是跨源，而插件自己的 `/sidebar/*` 路由不带 `Access-Control-Allow-*`，浏览器直接拒（文件树 / git / 编辑器全部请求失败）。WebSocket 反过来，必须用注入 origin：自定义 scheme 承载不了 `ws:`，而 `dsh-app://app` 的 host 是字面量 `app`，DNS 永远不解析。`tests/base-path.spec.ts` 钉住三种场景（壳内页面基址 + 注入 origin 的 socket、无页面基址时回退注入基址、普通 http 页面同源不变）。
- 👁️ **被 park 过的编辑器不再是一片空白**：原生页签在宿主里靠 `keepMounted` 存活，宿主把不活跃的 body **移动**进隐藏 seat、需要时再移回来——而移动一个节点**不改变它的 border box**，所以只看尺寸变化的 `ResizeObserver` 一次都不触发，一个在隐藏宿主里被打开的编辑器会把视口量成 0 并把这个空的虚拟视口一直留着（症状很有辨识度：**行号槽照常画，正文空白**）。现在每次「显现」都重新测量：`IntersectionObserver` 报显现本身（补上移动这条 ResizeObserver 看不见的路径），`requestAnimationFrame` 兜住「显现与挂载同帧」的那一次（此时 CodeMirror 的首次测量仍可能读到 0），另接 `visibilitychange` 与 `window` resize；四种观察器都可缺省、逐个 dispose，旧浏览器/测试环境不受影响。
- 🛡️ **会话切换不再把上一个项目的写操作带进新项目（[#848](https://github.com/omdsh-dev/DSH-better-sidebar/issues/848)）**：右侧栏的每个 page 都按「会话 + 页签 id」**复用同一个组件实例**，而页签 id 每会话重新计数——换会话（或换 cwd）时组件是**原地重渲染**而不是重挂，于是上一个项目里选中的行、打开的行菜单、内联重命名/新建编辑器、以及**已经弹出来的删除确认框**都会活到下一个项目里。最危险的是选中集：「删除选中」会把**新会话的 scope 配上一个会话的绝对路径**发给宿主，而 v0.23.0 起包含性检查是刻意移除的，宿主对绝对路径照单执行——**它会删掉另一个项目的文件**。现在这些状态随会话与 cwd 一起失效（选中集、锚点、行菜单、内联编辑器、确认框、拖拽落点、busy 标志、错误条），批量删除与打包构建按 generation 捕获自己的 scope、并把**结算**（pruneTree / 选中集 / busy / 任务条）在换代后退役（它们结算的是「在屏项目」的状态，已经不一定是自己开始的那个项目了）。
  - **一并修掉两处「靠 passive effect 兜底」的窗口**：换会话的清理写在 `useEffect` 里，而点击可以落在「swap 已提交、effect 尚未 flush」之间，此时 props 已经是新会话。单行删除的确认框与拖拽上传因此改为**在调用点复核自己 armed 时的 scope**（`sameScope`），不一致就整条请求不发（fail closed）；请求本身用 armed scope，scope 与路径永远同源。实测还原守卫即红：那个窗口里会发出 `fsRemove({sessionId:'s2',cwd:'/projects/beta'}, '/projects/alpha/a.ts')`。
  - 🧪 测试：新增 `tests/file-tree-session-scope.spec.tsx`（6 条：选中集/确认框随换代清除、同会话重渲染**不**清除、批量走的在途结算不写进新会话、上面那条窗口的判别性用例、以及一条钉住「请求里的 scope 与 path 必须同源」的正向对照——只数调用次数抓不到 scope 被换掉的回归）、`tests/task-window-delete-arm.spec.tsx`（3 条：任务窗口的两步删除按钮不跨任务武装）、`fs-operations` / `git-view-worktree` / `file-tree-archive` 各补相关用例。**已知未修（另立跟进）**：宿主侧 `fs.remove/rename/mkdir` 没有项目归属校验，客户端仍是唯一守卫；`isWorkspaceRoot` 的 `catch` 会吞掉 EACCES/EPERM 而回退到拼写比较。

- 🪟 **保存不再把 CRLF 文件写成 LF（[#871](https://github.com/omdsh-dev/DSH-better-sidebar/issues/871)）**：上一批只修了读取侧，写入侧仍有洞——编辑器传送的永远是 LF 文档（CodeMirror 没有别的行模型），而 `fs.write` 把它原样落盘，于是在 Windows 检出上**改一行 = 整文件 diff**。现在保存前用**同一趟** 64 KiB sniff 读取同时取出编码与行尾（`text-encoding.ts` 的 `encodingOfFile` 扩成 `fileFormatOf`，新增 `detectEol` / `restoreEol`），落盘改为 `encodeText(restoreEol(content, eol), encoding)`：CRLF 文件保持 CRLF、LF 文件不被引入 `\r`、已含 `\r\n` 的内容不会被写成 `\r\r\n`。口径与宿主自己的 `edit` 工具逐字一致（前 4096 字符多数票；孤立 `\r` 既不计票也不改写），所以插件保存与模型 `edit` 对同一个文件得到同一个结论——顺带核实：宿主的 `write` 工具**不做**这件事（`writeText` 原样写模型文本），模型整份覆盖时文件仍会变成 LF，那是宿主写入、插件无权干预，已在 issue 里留结论。**客户端零改动**，保存入口（含快捷键与草稿边沿）自动全覆盖。新文件仍是 UTF-8 + LF：「项目级行尾约定」不在本批范围。
- 🧪 测试：`tests/text-encoding.spec.ts` 补 3 条新用例（CRLF/LF 检测、多数票与孤立 `\r`、`restoreEol` 不双写）并把既有的编码三例扩成 `fileFormatOf` 断言；`tests/fs-write-route.spec.ts` 补 3 条端到端（CRLF 文件写 LF 文档后除被编辑行外全 CRLF 且无裸 `\n`、LF 文件不引入 `\r`、GBK + CRLF 组合下两个 restore 同时开火）。判别性：把 `restoreEol(...)` 换回 `content` → 2 条端到端红，其余仍绿。
- 🔎 **搜索框支持直接粘贴路径：指名路径 stat 直开、相对片段按路径匹配**（[#879](https://github.com/omdsh-dev/DSH-better-sidebar/issues/879)）：`fs.search` 之前把整个输入当作文件名子串在整个 cwd 树里递归匹配——文件名永不包含分隔符，所以粘贴任何带 `/` 的路径都是**结构性零命中**，却仍烧满 10 万条访问预算（实测含 worktree 森林的 Rust 仓库上 1.9s 返回 `{matches:[],truncated:true}`，工作区外文件如 `/tmp` 下的实验产物图因此在右侧无从预览）。现在 `searchFiles` 按查询形态分流：**指名单一目标的 query（绝对路径、`~/…`、`./x`、`../x`）经 `resolveTarget`——与 fs.read 同一解析原语（`~` 展开 #713、会话 cwd 拼接、win32 WSL/dsh-remote 命名空间改写、词法 resolve）——stat 直取**，命中返回**解析后的绝对路径**（resolve 剥掉 shell 补全带的尾分隔符；客户端对匹配行与树行做精确字符串比对，客户端 `resolveSidebarPath` 对绝对路径透传，TreePanel 现有点击链路零改动即可打开），目录目标按 #801 契约同列 `dirs`（行内树导航而非按文件打开；**工作区外的目录命中行只清空查询**——树以 cwd 为根，没有可导航的行，客户端守卫同时避免了 `ancestorDirs` 为外部路径合成垃圾 `expanded` 条目），目标缺失立即返回空结果（不再烧预算换一个注定为空的遍历）；**含分隔符的相对片段按根相对路径匹配**（大小写不敏感，Windows 两种分隔符都收；同名文件消歧正是 #306 的诉求）。引擎不参与路径分支——fd 的 `--fixed-strings` 不带 `--full-path`、rg 的三个 glob 以单路径段为匹配单元，路径语义由遍历独占，引擎 argv 构造零改动（新 skip 名仍由 `SKIP_DIR_NAMES` 派生进 fd `--exclude` / rg glob，`check:engines` 门禁不受影响）。用户 exclude 列表不作用于直开分支：粘贴路径是显式意图，与点击后的 `fs.read` 行为一致（fs.read 同样不应用 exclude）。POSIX 上 `\` 仍是文件名合法字符而非分隔符（`~\foo` 形态仅在 win32 计入路径手势）；单独的 `~` 按客户端 `isAbsolutePath` 的口径视为指名 home 目录，其余不带分隔符的 `~`/点前缀拼写（`util.ts~`、`~$doc.docx`、`.env`）仍是名字查询，引擎资格不受影响。
- 🧹 **噪声目录名单补 worktree 森林与语言环境**：`SKIP_DIR_NAMES` 增加 `.worktrees` / `.worktree`（两种 git worktree 布局拼写，`.worktrees/` 正是 DeepSeek Harness 自己的约定）、`target`（Rust / Maven 构建产物）、`venv` / `.venv` / `__pycache__`（Python 环境与字节码缓存）——此前两片 worktree 森林实测可烧掉 100k 预算的 97k，真实目录从未被遍历、`truncated` 恒真。walk 与两条引擎 argv 共用同一名单（fd `--exclude` 与 rg glob 对自动派生），引擎与遍历的跳过行为保持一致。
- 🧪 测试：`tests/fs-search.spec.ts` 新增 9 条——路径片段匹配（深度无关 / 大小写 / 目录行的 dirs 拆分 / 噪声围栏照常生效）、直开分支（文件与目录目标、目标缺失即空且 `maxVisited:1` 下仍 `truncated:false` 钉住「未走遍历」、尾分隔符 / `./` / `../` / `~` 经 `resolveTarget` 解析后返回解析路径）、`probed===false` 证明路径分支不触引擎、不带分隔符的 `~`/点前缀拼写仍是名字查询（引擎资格保持）、分隔符 query 不进引擎（假引擎返回污染行判别）、POSIX 反斜杠名字（探针式 skipIf 只在名字可存在的平台运行）、worktree/语言环境森林不进入；`tests/smoke.spec.ts` 新增 1 条路由级用例（绝对命中 / 立即空结果 / 相对片段 / `./` 锚定解析四态穿真实 mount）；`tests/file-tree-search-persist.spec.tsx` 新增 1 条（工作区外目录命中行只清空查询、不触发任何 toggle）。判别性：还原 `fs-search.ts` 的分支即红（引擎污染行会浮出来）；还原 skip 名单即红（森林内的 guide.md 命中）；拿掉客户端守卫即红（外部路径的垃圾 toggle 浮出）。
- 🐞 **修掉 `streamLines` 以 `exit` 结算子进程输出、负载下 fd 目录结果偶发静默清空**（[#883](https://github.com/omdsh-dev/DSH-better-sidebar/issues/883)）：Node 的 `exit` 在进程死亡**瞬间**触发，stdout 管道可能还有未排空的数据；正确信号是 **`close`**（进程结束**且 stdio 全部关闭**，stdout 读到 EOF、readline 的全部 `line` 事件已发出）。宿主负载高时 `exit` 抢在管道排空前到达，`lines` 数组还是空就 resolve——fd 双调用的第二路（`--type d`）最常受害，签名恒为 **`matches` 完好、`dirs: []`**，目录命中行退化为按文件打开（报 `is a directory`，正是 #801 修的错误面被偶发化）。实证（装 fd 的 Linux 宿主，`tests/search-engines.spec.ts` 单文件连跑）：干净 dev 基线 **7/30 复现**、签名恒一；`exit`→`close` 一行后 **0/30**。截断 / 超时 / spawn-error 三条既有结算路径换事件后语义不变（`finish` 幂等守卫 + `if (truncated)` 分支照旧）；探测函数的 `--version` 调用是 `stdio: 'ignore'`、只读退出码，`exit` 即正确信号，不改。上游 CI 从未暴露的原因：ubuntu lane 无 fd（真引擎用例自跳过，双 spawn 路径不存在）、ci-windows 串行跑撞不进竞态窗口——#872 记录的「慢机/负载才暴露」类隐患。
- 🧹 **`runChild` 的 fd 分支不再吞掉第二路的失败**：删除 `streamLines(dirChild, cap).catch(() => ({ lines: [], truncated: false }))`——rejection 现在流进 `runEngine` 既有的 broken 标记 + 本次回退 JS 遍历（与主路对称；旧 catch 把失败降级成「目录恰好为零」，在所有环境都不可见）。
- 🧪 测试：`setEngineHooks` 新增 `spawner` 缝隙（类型收窄为 `EngineSpawner`），两条**确定性**用例用脚本化 PassThrough 子进程直接钉住契约——「`exit` 先于 stdout 排空时零行丢失」（复放竞态的真实次序：先 exit、数据在途、close 后至；exit 版代码在「close 前仍未结算」断言即红）与「fd 目录路失败整路 reject 并标记 broken」（swallow-catch 版代码红在「以空 dirs resolve 而非 reject」）。判别性均已临时还原对应实现验证：还原 `exit` → 用例 1 红；还原 catch → 用例 2 红。真引擎用例（'matches literals…'）此前正是该竞态的偶发受害者，负载机器上 ~23% 概率红。
- 🪟 **修掉 CRLF 行尾文件在预览里的三层 `\r` 误判与「预览渲染两遍」（ci-windows 上暴露）**：Windows 检出下 README 的锚点用例全红，根因不是 slug 而是① `markdown-html.ts` 的 `isBlank`、`mermaid-blocks.ts` 的 `CLOSE_FENCE_RE`、`markdown-code.ts` 的 `closesFence` 都把行尾的 `\r` 当内容——于是 **HTML 段永不终止**（实测 `splitHtmlBlocks(README.md)`：LF 36 段 vs CRLF **4 段**，`# b` 被当原始 HTML 文字渲染）、**mermaid 围栏吞掉文件余下部分**、**链接改写从第一个围栏起全部失效**（首个分歧在第 16883 字节）；② `TextEditor` 的 draft 快照把 CodeMirror 归一化后的 LF 文档在挂载后一个 commit 发布出去，`previewMdText` 从 CRLF 翻成 LF，宿主 `MarkdownText` 于是重建了文本变化的标题节点——挂载那一趟写入的 **26/26 个 id 被丢弃**（断言时只剩 7/26、13/15 个 TOC 锚点 `id=missing`），MutationObserver 一个微任务后才自愈。现已把 draft 定义成「编辑」：与已加载正文逐字节相等（或行尾归一后相等）时不发布。
- 🧪 测试：新增 `tests/markdown-crlf.spec.ts`（7 条 **CRLF ≡ LF** 不变式，覆盖分段器 / mask / 两个改写器 / mermaid 分段器）与两条真实渲染器用例（含把 `README.md` **在内存里**转成 CRLF，让 ubuntu / macOS lane 也跑 Windows 的拼写）；测试脚手架 `scanDocumentAnchors` 改为 CRLF 安全（实测 CRLF 标题 0 → 26）。判别性：还原三个扫描文件 → 9 条红；还原 `TextEditor` → CRLF 检出下 2 条红（即 CI 原症状）。
- 📝 **已知未修（另立 [#871](https://github.com/omdsh-dev/DSH-better-sidebar/issues/871)）**：同一归一化意味着**保存会把 CRLF 文件写成 LF**（一次内容修改变成整文件 diff），需要产品取舍；本轮只修读取侧。
- 🔄 **模型改完文件后，正在看的预览自己刷新**（[#855](https://github.com/omdsh-dev/DSH-better-sidebar/issues/855)）：此前模型在会话里 `write` / `edit` 一个你正开着的文件，侧栏里仍是旧内容，只能手点刷新（或切走再切回、关掉重开）。现在**命中即静默重载**：走页头刷新按钮那条完全相同的加载路径（同样的 `fsRead` / `load()`），因此手动刷新入口原样保留。信号来自**插件自有的会话事件增量流** `changes.ops`（不是新的文件系统观察者）：宿主按 `seq > afterSeq` 增量下发 `tool/call` + `tool/result`，客户端折成文件操作后只认**结算成功**的 `write` / `edit`（`running === false && !isError`）——半写内容与失败的调用都不触发重载。**每会话一个共享轮询器**（`src/client/ops-stream.ts` 的成员选举，2.5s、self-scheduling，与文件变动页的会话透镜同一节奏、同一路由）：一个会话开 N 个编辑器 tab 每 tick 仍只有 **1 个** `changes.ops` 请求，页签全部离开即停；**没有 fs.watch，也没有任何周期性的 `fsRead` 指纹轮询**。**叠加口径**：文件变动页的**会话透镜保留它自己的轮询器**（两条流的可见性条件不同），所以同一会话**同时**开着会话透镜与编辑器时，该会话每 tick 是 **2 个** `changes.ops` 请求——「1 个」说的是编辑器这一份，不是全会话总数（把两者合并会改动会话透镜那条已被既有 spec 钉住的「只在透镜在屏时轮询」语义，见[设计文档 §4.1](docs/plans/2026-10-06-editor-auto-refresh.md)）。
  - **只刷新命中的那一个**：命中判定用 `resolveSidebarPath` 把模型写的相对路径按会话 cwd 归一（含 `.` / `..` 词法折叠、Windows 盘符与 UNC 大小写折叠），未命中的文件**零重读**、不重挂、不动滚动位置。
  - **脏态优先**：编辑器上报 `dirty` 时自动刷新**直接跳过**——草稿只活在编辑器实例里，重载会重挂它，用户没保存的输入永远不会被磁盘内容覆盖；处于**编辑态**（`mode === 'edit'`）同样跳过，免得光标跳走。**跳过不等于死路**：未 dirty 时既有的「编辑 → 预览」边沿照旧重载并拿到新内容（实测 `fsRead` 1→2，`tests/editor-refresh.spec.tsx` 的 B 例）；**dirty 时这条边沿自身也带 dirty 守卫**（`EditorHost.tsx` 的边沿判定要求 `dirty !== true`；`tests/editor-refresh.spec.tsx` 的 B 例两半都钉住了它——干净时 `fsRead` 1→2，dirty 时仍是 1）因而被抑制，此时的两条出口是**页头刷新按钮**（`window.confirm` 后重载，draft 换成新内容）与**「保存 → `fs-conflict` 横幅的 reload」**（`TextEditor.tsx` 的保存带 `mtimeMs` 基线，模型写过就会被拒成 `fs-conflict` 而不会静默覆盖模型字节，横幅里的 reload 就是新内容入口）。一句话：**dirty 期间保持旧内容直到用户显式动作，不存在看不到新内容的死路**。
  - **不误报历史**：流的第一帧是**基线**——打开文件之前会话里已经结算的写入一条都不会触发（该文件刚刚才被读过），只有**打开之后**才结算的动作会刷新。会话作用域按会话 id 分账，别的会话写同一个路径不会串台。
  - 🧪 测试：`tests/editor-auto-refresh.spec.tsx`（14 例，jsdom + 假计时器），每条都做了**还原源码即红**的证伪：拿掉重载调用 → 「命中即重读重渲染」与「相对路径命中」红；拿掉路径命中判定 → 「未命中零重读」红；拿掉 dirty 判定 → 「脏草稿不被覆盖」红；把每会话一条流改成全局共享 → 「另一会话写本文件不刷新」红（并带正向对照，证明两个编辑器确实都在轮询）；拿掉成员选举 → 「N 个 tab 每 tick 恰 1 个请求」红（3 个 tab 变 3 个请求）；拿掉编辑态判定 → 编辑态用例红；拿掉基线 → 「打开前写过的文件不被重读」红；放行 running / err 的调用 → 「结算成功才刷新」红；**放行 `kind === 'read'`** → 「模型 read 本文件零重读」红；**放松 `EditorHost` 的 `opBaseline` 守卫**（只留 `null` 判断、不再按路径比对基线）→ 「重新定向到刚被 touch 的路径不重复读」红（既有 12 例仍全绿）；**塞进一个周期性 `fsRead`** → 「无事件不轮询 fsRead」红。`tests/editor-refresh.spec.tsx` 的既有 4 条（#167）未改动、仍绿。
  - ⚠️ **滚动位置与「真实浏览器」边界（如实记录）**：重载走的是既有那条加载路径（与 #167 的保存后刷新、页头刷新按钮逐字相同），所以 markdown / html **预览态**的滚动位置由 `TextEditor` 既有的模块级 per-file 滚动记忆恢复（`previewScrollMemory` + 布局 effect；jsdom 量不出 `scrollHeight`，这一层是**读源码得出、未在真机浏览器验证**）；`code` 这类「编辑器就是唯一视图」的文件（`toolbar.mode` 恒为 `preview`）**无法保留光标/滚动**——重挂会回到文档开头，但**内容不会丢**（dirty 时根本不刷新）。真实浏览器里「预览是否真的刷到了新内容」这一层本轮**只在 jsdom 验证**，没有做真机点击验证。[设计文档](docs/plans/2026-10-06-editor-auto-refresh.md)
- 🔗 **Markdown 里的本地 `.md` 链接改在侧栏打开，标题锚点可跳转**（[#363](https://github.com/omdsh-dev/DSH-better-sidebar/issues/363)）：插件自绘的四处 markdown（编辑器预览 / 侧边对话转录 / 文件变动阅读视图 / 任务笔记）原先把 `[x](./other.md)` 渲染成**不可点的纯文本**——宿主渲染器只有在 `MarkdownDelegateProvider` 提供 `openFile` 时才把本地目标变成可点元素，且它自己的 `parseFileLink` **只认行号 fragment**（`#L24`），带标题 fragment 会让整个目标判为非法，于是「点了没反应」。现在链接被判为「同文档 fragment」或「要打开的文件」：同文档的就地滚动预览**自己的滚动容器**（不用 `window.scrollTo`，也不用 `scrollIntoView`——后者会连整条侧栏一起滚），跨文件的把 fragment 以 `%23` 编码带过宿主解析器、按「会话 + 绝对路径」暂存，目标文件渲染出来后落到对应标题。

- 🔗 **Markdown 里的本地 `.md` 链接改在侧栏打开，标题锚点可跳转**（贡献者 PR [#363](https://github.com/omdsh-dev/DSH-better-sidebar/pull/363)（@rijiu915）提出方向；因宿主渲染器的两条硬约束——本地链接无官方 delegate 时退化为纯文本、`#标题` 片段被 `parseFileLink` 判非法——维护者以**官方 `MarkdownDelegateProvider` + `%23` 片段载体**重新实现，该 PR 已带署名关闭）：插件自绘的四处 markdown（编辑器预览 / 侧边对话转录 / 文件变动阅读视图 / 任务笔记）原先把 `[x](./other.md)` 渲染成**不可点的纯文本**——宿主渲染器只有在 `MarkdownDelegateProvider` 提供 `openFile` 时才把本地目标变成可点元素，且它自己的 `parseFileLink` **只认行号 fragment**（`#L24`），带标题 fragment 会让整个目标判为非法，于是「点了没反应」。现在链接被判为「同文档 fragment」或「要打开的文件」：同文档的就地滚动预览**自己的滚动容器**（不用 `window.scrollTo`，也不用 `scrollIntoView`——后者会连整条侧栏一起滚），跨文件的把 fragment 以 `%23` 编码带过宿主解析器、按「会话 + 绝对路径」暂存，目标文件渲染出来后落到对应标题。
  - **标题 id 现在与 GitHub 逐字一致**：`githubHeadingSlug` 改成 GitHub `github-slugger` 的真实规则——**不 trim、不折叠连续空白**（每个空格各转一个 `-`）、删 emoji 与 `\uFE0F` 等 variation selector、删标点与符号、保留任意文字系统的字母/数字/组合标记、重复标题 `-1`/`-2`，文档里已存在的显式 id 先占用。**这是本批最有用户价值的一处**：仓库自己的两份 README 目录锚点因此从 **0/15 全部失效**（点击被认领成按钮但 `scrollTop` 纹丝不动，静默 no-op）变为 **15/15 全部可用**（真实 `TextEditor` + 真实宿主 `MarkdownText` 渲染后逐个锚点点击实测）。旧实现错在两处：先 `trim` 再把空白折叠成一个 `-`（GitHub 两者都不做，`## 🛠️ Development & Build` 的真实 id 是 `-development--build`），以及保留 `\p{M}` 而把 VS16 留在 id 里（`🖼️ 特性巡礼` 曾得到含不可见字符的 `"\uFE0F-特性巡礼"`）。
  - 🧹 `<a id="x"></a>` 这类空显式锚点（GitHub README 常用）被标为 `hidden`——不再占版面，id 仍在，`#x` 深链照旧。
  - **范围决定**：非 markdown 的本地链接（`./notes.txt`、`./pic.png`、`./docs`）**维持纯文本不变**——本批只认领 `.md` / `.markdown`，目的是不把用户交到插件不打算服务的动作上。`#L24` 行号目标仍交给宿主自己的语法，**本批不做「打开后跳到第 24 行」**。
  - 🧪 测试：`tests/markdown-navigation.spec.ts`（认领判定 / `%23` 载体 / 幂等 / 跨文件 fragment 表）、`tests/markdown-slug.spec.ts`（**以真实 `github-slugger` 正则做对照**的 slug 判定 + 两份 README 的锚点解析率断言）、`tests/markdown-surface.spec.tsx`（真实渲染下的 host delegate 点击路径、祖先滚动容器、跨文件落点）。
- 🐞 **修掉 `~~~` 代码围栏内的链接与图片被改写**：两份源码改写器（`markdown-images.ts` / `markdown-navigation.ts`）各自内联的围栏 mask 只认三个反引号，于是 `~~~` 围栏里当作**示例**展示的 `[y](./b.md#u)` 会被写成 `[y](./b.md%23u)`、`![i](./p.png)` 会被写成 `/sidebar/file` URL（与 58d7f71 基线逐字对比，这是本批唯一的渲染差异）。现在抽出一个共享 mask（`src/client/markdown-code.ts`，CommonMark 规则：**3 个及以上反引号或 3 个及以上波浪号**开栏、闭合不短于开栏、未闭合则延伸到文末），两个 pass 共用。**图片那条盲区是既有缺陷而非本批引入**（58d7f71 上 `rewriteLocalImageUrls('~~~\n![i](./p.png)\n~~~')` 已经会改写），一并修掉。
- 📝 如实记录的窄边（不修、无损坏）：目的地含**转义括号**（`[x](./a\(1\).md)`）或**单引号 title**（`[x](./a.md 'title')`）的链接不会被认领，回退成纯文本——与本批之前的渲染逐字一致。

- 💻 **底部工作台也有终端了**（[#774](https://github.com/omdsh-dev/DSH-better-sidebar/issues/774)）：`+` 菜单新增内置类型 **`terminal-bottom`**——页面是插件自绘的 xterm，**进程由宿主的会话级终端服务 `ctx.webTerminals` 供给**（`@deepseek-ai/dsh-api-terminal-controller` 的 client 半边），插件不持有 PTY，也与右侧栏那条 **互不干扰**（右列仍是 `ui-sidebar-terminal` 的地盘）。**恢复语义**：页面每次都用**同一份 `(sessionId, key, contentId)`** 调宿主的 `webTerminals.view()`，宿主持久化在 localStorage 的 `(会话, contentId) → 终端 id` 绑定因此能在刷新后认回**同一个 shell**；`terminalId` **不写进 `tab.meta`**（`view()` 显式传 id 会关掉宿主的「缺了就建」，一个过期 id 会把页签永久卡在 `missingTerminal`），DSH 重启后 PTY 已消失而绑定还在，所以状态面板的「**新建终端**」按钮把 `tab.meta.terminalRun` +1 换一代 `contentId` 另铸进程。**关页签**才结束进程（`onClose` → `webTerminals.close()`），卸载**不**关——宿主的契约是「视图跨 DOM 卸载存活」，这正是刷新能认回同一个 shell 的原因。宿主没挂终端控制器时该行置灰、页面显示「宿主未提供终端能力」，**不**把整行拖成 `pending`（`webTerminals` 走结构化探测，没有写进 `dsh.client.inject`）。
- 🧩 **新 API：`TabDescriptor.bottomOnly`**（#774）——只投插件自己的底部工作台、**永不注册原生右侧栏承载面**的类型：`openTab` 落点强制 `'bottom'`（`target: 'side'` 也被改道），原生 tab 类型与 guide 条目都不注册。它是 `terminal-bottom` 不变成「宿主右栏里第二个终端胶囊」的全部机制（挂载 lane 钉住宿主 `terminal` guide 条目恰好 1 条），也**不是** `hidden` 的替代品——后者会连 `+` 菜单一起摘掉。字段说明与承载面差异已进 [接入指南](docs/external-plugin-guide.md)，内置清单从 5 变 6。
- 📦 **新依赖 `@xterm/xterm@^6.0.0` + `@xterm/addon-fit@^0.11.0`**（与宿主自用版本一致，两者安装期零脚本），**只进新 chunk `lib/client-terminal.js`**：核心包 `lib/client.js` 里连一处 `@xterm/xterm` / `xterm-char-measure-element` 都没有（chunk **748,716** 字节，xterm 与它的样式表整份在内；实测于合并 dev 之后的树，该 chunk 还内嵌 zh/en 词典，所以数字随词典增删浮动——#774 分支单独构建时是 749,897 字节），并已写进 `package.json#files` 与 registry 清单——chunk 名镜像点同步到 8 处。
- 🧪 测试：`tests/terminal-tab.spec.tsx`（15 条，jsdom + `vi.mock` 掉 xterm/addon-fit，钉住 `view()` 调用形状与 contentId 恒定性、mount/detach、`write`/`resize` 转发与上限夹紧、snapshot 重放 + `acknowledge`、无服务降级、「新建终端」走真实 `updateTab` 路由、`onClose` → `close()`）；`tests/builtins.spec.ts` 内置清单 5 → 6 并新增「`terminal-bottom` 是 `bottomOnly`，其余内置都不是」；`tests/native-registration.spec.ts` 新增「`bottomOnly` 类型一个原生 tab 类型、一个 slot、一条 guide 条目都不产生」（**删掉 `sync()` 里那行 skip 即红**——此前这半边只有挂载 lane 抓得住）；`tests/chunk-artifact.spec.ts` 新增「chunk 里必须有 xterm、核心包里一处都不许有」的产物断言；`tests/e2e/mount.e2e.ts` 新增第三条真实浏览器用例（展开底部 → **空面板里的「Terminal」类型卡片** → 断言 `.xterm` 挂载、`/sidebar/bundle/terminal.js` 有响应、无 pageerror，且宿主 `terminal` guide 条目**仍恰好 1 条**、`terminal-bottom` 的 guide 条目**为 0**；`+` 菜单那条点击路径 lane 里没有覆盖，两条入口共用同一份 `buildNewTabOptions`）。
- 📄 词条 `terminalNew` / `terminalUnavailable` / `terminalGone` 进 `locales.ts` 的 zh/en 与 19 份第三语言词典。[设计文档](docs/plans/2026-10-05-bottom-terminal-tab.md)。

- 🧹 **移除「位置兼容模式 / 标题栏条带」整套机制与设置**（[#430](https://github.com/omdsh-dev/DSH-better-sidebar/issues/430)，细节与消费者普查见 [移除记录](docs/plans/2026-10-05-remove-titlebar-compat-strip.md)）：这套设置想让人手动声明「我的桌面壳在顶部占了 N 像素」、好让插件把内容下移，但**插件内部早已没有消费者**——唯一的三条读 `--dsh-title-bar-strip` 的 CSS 规则随「顶部自绘 chrome 交还宿主」在 v0.19.0（`223b254`）删除，而用户期望被移动的「侧边栏按钮」是**宿主原生控件**（插件没有它的位置 API），宿主也不读这条契约（DSH 源码树对该契约与 `desktopWindow` 全 0 命中）。于是改设置只会写一个没人读的变量、**什么都不动**。本版把整套机制删除：`titlebar-strip.ts` / `wco.ts` / `shell-presets.ts` 三个模块与各自 spec、`titleBarScheme` / `titleBarPresetId` / `titleBarCompat` / `titleBarStripPx` 四个偏好键与设置界面、12 个词典 key × 21 份词典、挂载 lane 里两条 WCO / preset 场景。**保留**：`desktop-env.ts` 的 `hostTransportBase()`（反向代理前缀与 `dsh-app://` 解析基准，另有 3 个消费者）与「**自定义 CSS**」逃生口（改为独立分组、**非空即生效**）。旧偏好数据**安全忽略**（宿主 schema 为 OPEN 不报错、客户端 `parsePrefs` 只按声明字段构造、一次性 `settings.yaml` 回迁丢弃未声明键），三层各有测试与变异证伪。
- 🧪 测试：新增「旧数据被安全忽略」三层断言（`tests/prefs.spec.ts` / `tests/plugin-shape.spec.ts` / `tests/smoke.spec.ts`），挂载 lane 改为**负向断言**（戳记 URL 下 `body[data-dsh-title-bar-compat]` 必须缺席、`--dsh-title-bar-strip` 必须为空）并保留「自定义 CSS 实时注入」用例；删除 5 个只服务该机制的 spec。
- 🗂️ **资源管理器补「新建文件」**（[#132](https://github.com/omdsh-dev/DSH-better-sidebar/issues/132)，移植贡献者 PR [#832](https://github.com/omdsh-dev/DSH-better-sidebar/pull/832) 的交互语义）：目录行右键「新建文件夹」旁新增「**新建文件**」，在该层顶部插入同款行内输入（Enter 提交 / Escape 取消 / 失焦提交 / IME 保护，图标跟随输入的文件名），与「新建文件夹」**互斥**（开一个即关另一个）。与 PR 的差别是**写路径落在服务端**：新增路由 `fs.createFile` → `fs-operations.ts` 的 `createWorkspaceFile`，复用既有 rename/mkdir 的单段名与「已存在即拒」规则（`fs-error` 409，同一句 `"x" already exists`），并额外拒绝 Windows 非法字符（`< > : " | ? *` 与控制字符）与保留设备名（CON / PRN / AUX / NUL / COM1-9 / LPT1-9，带不带扩展名都拒）；落盘用 `wx`，**同名文件绝不被截断**；客户端在已加载的那一层先做一次大小写不敏感的占用检查（`newFileExists`），服务端仍是最终裁决。词条 `newFile` / `newFilePlaceholder` / `newFileInvalid` / `newFileExists` 同批进入 `locales.ts` 的 zh/en 与 19 份第三语言词典。
- ↕️ **资源管理器排序三档**（[#132](https://github.com/omdsh-dev/DSH-better-sidebar/issues/132)）：文件树头部工具区（刷新 / 上传按钮旁）新增排序菜单——**按名称 / 按类型**二选一（打勾）+ **文件夹优先**独立开关。排序作用于 `level.entries` 的**副本**，不改服务端、不原地重排共享的目录缓存；**默认（名称 + 文件夹优先）与宿主原有顺序逐元素一致**（`tests/file-tree-sort.spec.tsx` 直接拿 `fs-tree.ts` 的 `compareEntries` 当基准）。「按修改时间」不在本批范围（维护者另立 issue）。
- 🧪 测试：`tests/fs-create-file.spec.ts`（11 例：成功 / 根目录为父 / 空名·`.`·`..`·分隔符·`../escape` 路径穿越 / 全部 Windows 非法字符 / 保留名与近似名 / 已存在且内容不被截断 / 同名为目录 / 不可写父目录 / 工作区外父目录 / 路由 200·409·400 三态），`tests/file-tree-new-file.spec.tsx`（11 例：菜单只在目录行、根层与子层提交、Escape、非法名、占用名、服务端拒绝进错误条、失焦提交、两种创建器互斥），`tests/file-tree-sort.spec.tsx`（12 例：三档顺序、文件夹优先两种取值、默认等于宿主顺序、不原地排序、`typeOf`，以及 FileTree 渲染与 TreePanel 头部控件端到端切档）。

- 📑 **Tab 右键菜单补两项**（[#109](https://github.com/omdsh-dev/DSH-better-sidebar/issues/109)）：「**关闭全部页签**」与「**在资源管理器中定位**」。前者作用域与相邻三项一致——**右键所在的那个标签组**（分栏各管各的），含右键的那个页签本身（这是它与「关闭其他页签」的区别），逐条走既有单页签关闭路径（descriptor `onClose` 生命周期 + 终端 pty 释放 + 会话作用域），页签在滚动视口外也能关；菜单只从页签上打开，所以该项恒可用。后者对页签关联的文件（`tab.path`，即编辑器/文件夹窗口）调用宿主 **open-in-app** 的 reveal——与资源管理器行右键「在文件管理器中显示」**同一个适配器**（`createOpenInApp` → `ctx.remote.session.openWorkspacePath({ action: 'reveal' })`），不新增任何宿主调用；变更 / 任务 / 侧边对话 / diff 页签没有可定位的文件（diff 的 ref 是仓库相对路径，不是宿主能定位的路径），该项置灰，无 resolver 时同样置灰。词条 `closeAllTabs` / `revealTabInFileManager` 同批进入 `locales.ts` 的 zh/en 与 19 份第三语言词典。
- 🧪 测试：`tests/tab-bar-context-menu.spec.tsx` 把菜单整份钉到 **6 项**（标签序 + 每行 disabled 数组），新增「关闭全部」「定位」「无关联文件置灰」「无 resolver 置灰」用例，并新增一条 Workbench 用例钉住 reveal resolver 穿到**分栏后每个 pane 的** tab 条（回退任一层传递即红）。
- 🔍 **文件搜索优先走本机原生引擎（fd / ripgrep），缺失或失败自动回退 JS 遍历**（[#203](https://github.com/omdsh-dev/DSH-better-sidebar/issues/203)，PR [#303](https://github.com/omdsh-dev/DSH-better-sidebar/pull/303) 重写落地）：`fs.search` 之前是纯 JS 递归遍历，十万级目录秒级、10 万条访问预算一顶就静默截断。现在启动后惰性探测一次（每个候选二进制 `--version` 500ms 内验证通过才用，进程内缓存），探到就用引擎，探不到/运行失败回退原遍历；rg 优先用 DSH 自己捆绑的 `@vscode/ripgrep`（agent 侧搜索工具同一个二进制，从 CLI 入口的依赖树推导候选路径），fd 走 `--fixed-strings` 字面量匹配。噪声目录排除名单单源化到 `SKIP_DIR_NAMES`（18 项，walk 与两条 argv 共用），引擎输出统一归一化成 walk 契约（根相对、`/` 分隔、大小写不敏感），**路由与客户端零改动**。**目录命中按 #801 的契约同时产出 `dirs`**：fd 用 `--type d` 直接列目录，rg 由文件路径倒推匹配的目录段（`deriveRgMatches`）——唯一残留差异是**空目录在 rg 下不可见**（已记录）。运行失败禁用该引擎（坏二进制不该拖慢后续搜索），**超时只降级本次**（树太大不等于二进制坏）。调试插桩 `DSH_SEARCH_DEBUG=1` 写 `$DSH_HOME/search-debug.log`，默认完全静默。Windows 侧由 `ci-windows` lane 承载：`choco install fd ripgrep` + `pnpm check:engines` 对插件自己的 argv 做字节级断言（不得含 `\`/CR、非 ASCII 文件名必须命中）。
- 🧪 测试：`tests/search-engines.spec.ts`（探测缓存 / 失败禁用 / 超时不禁用 / argv 对称性 / `deriveRgMatches` / 捆绑 rg 候选路径推导 / 真引擎在场时的端到端），`tests/fs-search.spec.ts` 的 dispatch 组（引擎优先、`dirs` 透传、预算透传、运行失败回退并禁用）。

### v0.24.1

> 🎁 **本版包含从 v0.22.1 起的全部内容**（v0.23.0 的文件页 / 文件变动页 UI/UX 重构与性能打磨、v0.24.0 的 DSH 0.2.0-rc.1 支持线前移，以及本节的修复）。
>
> 🐞 **修复版**：文件树「一操作就整体刷新」的两处根因。① 原生承载面（`src/client/native/index.ts` 的 `sync()`）把 `files` 接管项当成多余注册——它按 KIND 记账、永远不在 `wanted` 里，于是**每次会话状态写入**都被 dispose + 重建；替换 slot 注册等于替换宿主的 slot entry，**整个插件 tab body 被卸载重挂**（展开/收起、切 tab、拖底部工作台都会触发）→ 文件树丢失层缓存、滚动位置与目录 watcher，并重新 `fs.trees([root, ...expanded])` 重列整棵可见树。② 目录实时刷新（`FileTree.tsx` 的 `retryDir`）**先把该层缓存删掉**再请求，行被占位替换后重建（构建 / 格式化 / 模型跑 bash 时整层闪空）。

- 🧪 判别性证据：真实挂载 lane 新增 `tests/e2e/zz-expand-refresh.e2e.ts`（展开只请求该层、tab body 存活、行数不归零；回退任一修复即红），配套两个 jsdom 单测（回退后 `registered` 6 → 12、`disposed` 全是 `dsh-better-sidebar:files`；另一条断言重列期间旧行仍在屏）
- 📉 修复后实测（40 子项目录）：展开 `fs.trees` payload 由 `[root, big]`（空缓存特征）变为 **`[big]`**，新开 WebSocket 1 → **0**，被删行 45 → **0**，外部写入由「删 40 建 40」变为 **只增 1 行**
- 🔧 `src/fs-watch.ts` / `use-dir-watch.ts` / `TreePanel.tsx` / `tab-adapter.tsx` 零改动（`fs.watch` 新建自身不投递事件，已实测证伪）

### v0.24.0

> 📦 **支持线前移**：仅适配 DSH **0.2.0-rc.1+**（peer 下限 `^0.2.0-rc.1`，CI 钉 `@deepseek-ai/dsh@0.2.0-rc.1`）。**0.1.7 线（含 npm `latest` 的 0.1.7-rc.2）请固定 v0.22.1（0.1.7 线最后发布的版本）**——宿主 0.2.0 的启动兼容性预检按 `semver.satisfies(宿主版本, peer范围, {includePrerelease:true})` 判定，caret 范围跨 minor 不成立（实测 `^0.1.7-rc.1` 对 `0.2.0-rc.1` 为 **false**，整行会被静默禁用），因此本版不保留任何 0.1.7 兼容分支。

- 📦 **基线抬到 `0.2.0-rc.1`**：14 条 DSH peer + 27 个 `@deepseek-ai/*` devDependencies 同步钉版；`dsh.plugin.json` 的 `engines.dsh` 随之前移；挂载 lane（`scripts/e2e-common.sh`）与 CI 钉版同步。
- 🔍 **适配前的实测结论（纯增量，故无运行时改动）**：本插件消费的 19 个宿主包里**零个值导出被删除**；类型面仅 `dsh-client-ui-primitives`（`DisclosureRow`/`TextShimmer`/`Tooltip` 新增可选 prop、overlay 顶部内距）、`dsh-session`（新增 `ToolCallRecovery`）、`dsh-api-remotes`（新增 product-analytics remote）有变化；会话格式仍 **v4**（无迁移包）、`SUBAGENT_DESCRIPTOR_VERSION` 仍 **3**、`dsh/lib/bin.js`（`dsh plugin` / `dsh web` / 启动行 / `--version`）与 `dsh-client-modules` 运行时**逐字节相同**、web profile 的客户端 inject 列表相同、`ui-primitives` 的裸 import 集合相同（无需新增测试期依赖）。
- 🧩 **宿主 web profile 组成变化与本插件无关但已核对**：新增 desktop-only 的 `product-analytics` / `desktop-product-telemetry`（web profile 上 `disabled`）；原先就 `disabled` 的 `time-context` / `schedule` / `ui-schedule` 三行移入可选的 `dsh-experimental-schedule-bundle`。「宿主 tab 只有 terminal、browser 缺席」的挂载断言不受影响。
- 🧪 **测试与规则**：`tests/market-manifest.spec.ts` 的 peer 形状断言改为钉当前基线 tuple，并把「caret 跨 minor 必失效」写进注释（这条与 §3.4 第 12 条里「includePrerelease 更宽松」的经验不冲突：宽松只发生在同一 minor 内）。
- ⚠️ **唯一残留**：可选集成 `@huanlin/dsh-plugin-better-locale`（未被任何源码/测试 import，仅结构化运行时探测）的 peer 钉在 `^0.1.0-rc.8`，其最新 0.4.3 同样钉 `^0.1.5-rc.2`——两者在 0.2.0 上都会被宿主预检禁用，故 `pnpm peers check` 会报它的 5 条 unmet peer。这是上游未适配 0.2.0 的结果，与本插件自身 14 条 peer 无关。
### v0.23.0

> 🧭 **开发线版本（从未发布到 npm，全部内容随 v0.24.1 一并发布）**：文件页与文件变动页的整体 UI/UX 重构，加上一轮性能与交互打磨。文件页新增 **Ctrl/Cmd 与 Shift 多选**（VS Code 语义）、批量操作条、**Git 变更着色**（与 VS Code 同色的新增/修改/删除/冲突，目录带汇总点）、**新建文件夹**、拖拽上传体验重做；**多选可右键「压缩并下载」**，打包在宿主侧成为带进度的任务（`archive.build` / `archive.status`，逐条目回调，4 并发 + 5 分钟 TTL + sessionId 绑定）。「打开方式」改为**双源并存**：宿主探测到的本机关联应用（资源管理器 / VS Code / Cursor / Zed / 自定义编辑器，含 SSH 远端）与插件自研目标，可用设置开关 `openWithPluginTargets` 强制并存；右键菜单收敛层级（一级只留默认动作，应用列表进子菜单）。文件变动页**重构为层级树**，Git 视角（工作区 / 暂存 / 历史）与 Agent 视角（会话内改动）各自保留，目录行可暂存/取消暂存。交互与性能：`/sidebar/api/fs.tree` 实测 **22.8ms → 3.8ms**（10k 条目，readdir 一次取回 + 只为 cap 建行 + 小写比较排序 + 1.5s 目录级缓存，由写操作与 fs-watch 失效），新增批量路由 `fs.trees`（挂载/刷新的 N+1 请求变 1 个），右键菜单打开不再重列目录、行不再随 git 轮询重渲染。修掉「在侧边打开」没有效果（原来只写未展开的底部工作台，现按承载面分流到宿主 `openResource(preferNewPane)` 真正分栏）。

- ⚠️ **行为变更（安全相关）**：**删除工作区路径检测**——插件 fs 路由（tree/read/write/rename/remove/mkdir/媒体/HTML/upload/archive）不再做包含性检查，可读写宿主用户能访问的任意路径（仅受 OS 权限约束），`workspaceFence` 设置与围栏提示一并移除。
- 🧩 抽出可复用的全局组件与共享 store（`IconButton` / `Chip` / `SectionHeader` / `Notice` / `ConfirmDialog` / `StatusBadge` + 共享 git 状态 store），皮肤契约（`tests/theme.spec.ts`）继续守护；ZIP 打包器自研（无第三方依赖）并修掉非 latin1 文件名的下载头 500（RFC 5987）。
- 🐞 同时修掉：关闭文件后返回文件树时展开状态被重置（原生承载面的展开集合原先按 tab 记录，现改为**每会话状态**的投影）。

### v0.22.1

> 📦 **正式版**（npm `latest`）：仅支持 **DSH 0.1.7-rc.1+**（peer 下限 `^0.1.7-rc.1`，CI 钉 `@deepseek-ai/dsh@0.1.7-rc.1`）——**支持线不变**，0.21.1 / 0.22.0 的用户直接升级即可；**DSH 0.1.6-alpha.2 及更早请继续固定 v0.19.1**。这是一次补丁版：两个缺陷在真机上可稳定复现，而当时的单元测试**全绿**。

- 🐛 **`files` 接管 id 被孤儿化 → `native register files error: … already registered` 刷屏 + 文件树落到宿主空态（需刷新页面才恢复）**（社区 issue #770 / #771 / #766）。根因链由官方桌面壳日志逐字确认（`desktop.frontdesk.log` 2026-09-27 15:51:39.338）：客户端条目替换（插件市场更新 / Plugins 页禁用→启用 / HMR 重打）期间，插件 teardown 逐个注销内置描述符 → `service.notify()`（同步内联）驱动 `sync()` 在**已经 inactive** 的插件上下文上运行；清理循环把**不是描述符**的 `files` 接管释放后又**在同一轮里重建**它——`tabs.register` 建在**宿主**上下文上（宿主上下文仍活着）因此照样取走 id，紧随的 `ctx.slots.inject` 建在插件上下文上抛 `cannot create effect on inactive context`，`live.set(FILES_KIND, …)` 永不执行，disposer 丢失 → 该 id 在**整个页面生命周期内不可再注册**。修复（社区 PR #777，@yanzhaohui1999）：① 清理循环**跳过 `FILES_KIND`**——接管的寿命只由编辑器类型的 `wantsFiles/hasFiles` 开关与 seat disposer 决定；② **任何在宿主取走 id 之后失败的注册都回滚释放**该 type 与已建好的槽位，失败只留一个「下次通知可重试」的状态，绝不留下无处释放的 id；③ teardown / 清理循环逐个安全释放（一个释放抛错不再中断其余）。
- 🐛 **macOS 桌面版窗口拖拽「拖一次就失效」并且双击标题栏缩放也失效**（issue #772）。插件宿主是直挂 `body` 的子元素，宿主的 `html[data-platform=darwin] body > :not(#root) { -webkit-app-region: no-drag }`（选择器含 id，只有 `!important` 能压过）命中它，而 app-region **无视 `pointer-events`**——铺满视口的面板层把下面每条 `[data-window-drag]` 拖拽带一起抵消。修复（社区 PR #773 合并；随后 #786 补齐）：`[data-dsh-better-sidebar]`、`[data-dsh-panel-host]`（`> *` 保持 `no-drag`）与放大视图 `.mermaidModal` 用**中性值** `-webkit-app-region: initial !important` 退出计算——`initial` 的计算值 `none` **不**扣减拖拽区，而字面量 `none` 不是中性值（它计算成 `no-drag`）；交互弹层（`.selectionPopup`、`FloatingWindow`、`AnchoredPopover`）**不**加 `initial`，否则按下会变成拖窗（重演 #103/#111）。
- ✅ **守护**：`tests/native-registration.spec.ts` 把两条不变量钉在注册表的**事件日志**上（在未修复代码上 4/4 红，且「失败后仍能重新注册」不再是非判别断言）；槽位失败判据改为 `name::key`，让 `registerSlots` 的**部分回滚**释放路径真正被执行；新增**部署级回归门** `tests/e2e/native-reload.e2e.ts`（`utimesSync` 已安装的 `lib/client.js` → 页面内条目替换 → 断言无 `native register … error`、无诊断条、`files` 接管重新可用；npm 0.22.0 上连续 3 次运行全红、修复版连续 3 次全绿（该用例只有 1 个 test，重复跑三次））。拖拽契约由 `tests/panel-host-css.spec.ts` 在 Linux 的 `pnpm test` 里钉形状（无 macOS runner），并由挂载 lane 的**真实级联探针**按宿主规则读计算值（面板宿主/放大视图在未修复产物上都判红）。
- 📐 **基线不变**：`@deepseek-ai/dsh-*` 仍钉 `0.1.7-rc.1`，peer 下限 `^0.1.7-rc.1`；无公共 API / 契约 / 词典 / chunk 改动。事故记录与「为什么否决 #766 的吸收方案」见 [docs/plans/2026-09-28-native-files-takeover-reload-leak.md](./docs/plans/2026-09-28-native-files-takeover-reload-leak.md)。
- 🧪 **验证**：`pnpm test` 122 files / 1293 passed / 9 skipped；`pnpm test:mount` 与 `DSH_CMD=… pnpm test:mount:aggregate` 绿；打包产物里 `app-region:initial!important` ×2、`no-drag` ×2。

### v0.22.0

> 📦 **正式版**（npm `latest`）：仅支持 **DSH 0.1.7-rc.1+**（peer 下限 `^0.1.7-rc.1`，CI 钉 `@deepseek-ai/dsh@0.1.7-rc.1`）——本版没有动支持线，0.21.1 的用户直接升级即可。**DSH 0.1.6-alpha.2 及更早仍请固定 v0.19.1**。主内容是把任务管理页从「子代理拓扑」重做成**工作流图**，并在随后几轮里按真机反馈打磨；期间 DSH 0.1.7 删掉了 Agent Teams 的 Remote 方法，团队与后台任务两个数据面随之改写。

- 🧩 **任务管理页 = 工作流图（全新主显示模式）**：会话树渲染为分层节点 + 贝塞尔连线的画布——拖拽平移、滚轮缩放到光标、内容包围盒居中适配（双击背景重新适配）、右下角控制条（图/树切换 + 折叠开关 + 缩放 + 适配）。**经典缩进树保留**（键盘可导航），两种模式共享同一个视图模型，折叠状态与团队富化不会视觉漂移；默认视图走设置里的偏好。
- 🃏 **双段式节点卡**：上段 = 类型徽章（主代理 / 子代理 / 成员 / 工作流 / 已完成聚合）+ 相位徽标 + 名称 + 元信息；下段小条 = 状态点 + 状态词 + **主 Agent 同款合并活动行**（并发工具按类别归并 + 计数 + 最新在跑那条的细节，措辞直接取宿主 `chat` 命名空间的词条）+ 已完成节点的折叠 chevron。运行中小条从左到右**完整扫过**（1.5s，令牌渐变，`prefers-reduced-motion` 下关闭）。卡片 8px 圆角、只用上段极淡底色表达层级、当前会话用加粗 accent 描边。
- 🔀 **工作流 run 入图**：宿主侧从 `tool-workflow/*` 会话事件折叠出 run（与官方 workflow-run 面板同一批事件），run 挂在发起代理下、成员 agent 重新挂到 run 节点下并按相位分框、同色相位徽标；catalog 里没有的成员用 run 自身数据合成占位节点，所以跑完的 run 仍能看到它的成员。
- 🗂 **折叠分两组，各自说清自己是什么**：`✓ N 已完成`（已完成 + 出错，失败会单独报 `出错 N`）与 `N 个待命`（跑完一轮、随时可被叫起来的 teammate）是**两行**；**手动 chevron 永远有效**（不设阈值），**自动聚合**只在「待命成员 ≥3」时收空闲成员——1~2 个待命成员就是这个团队的工作集，而且它们的卡上会挂任务行。聚合卡名字行写「前两个名字 + `+N`」，点聚合全部展开。
- 🪟 **两个常驻浮动窗**（抽出可复用的 `FloatingWindow`）：后台任务输出与共享任务详情/编辑都在其中——可拖拽、可四边拉伸、内容区自滚动、只靠关闭按钮或 Escape 结束时消失（外部点击、失焦、锚点离屏都不关）。任务窗把窗口余量交给描述区（编辑态交给多行输入框），拉大窗口是给内容更多空间而不是留白；动作行固定在 footer，长描述不会把按钮推出视野。
- 👥 **Agent Teams 任务板（实验层）**：团队成员富化到对应节点上、常驻任务条列出成员与共享任务；任务状态机跟随宿主（待办 → 认领 → 进行中 → 完成 → 重开）+ 改派 / 编辑 / 两击删除，CAS 过期修订单独提示（别人改过 → 已刷新）。**成员活动由 `subagents.live` 的 running 叠加**，不是在客户端猜。
- 🔄 **后台任务改读宿主客户端服务**：0.1.7 的 web profile 挂载客户端 `ctx.jobs`（推送 roster + 非消费输出流 + kill），插件因此删掉自建的 `jobs.list` / `jobs.output` / `jobs.kill` 三条路由与事件回放镜像，也彻底不碰模型 `job_output` 游标（宿主把这层约束变成了能力）。输出改在常驻浮动窗里流式显示并尾随，代理数 ≥ 8 时抽屉自动折叠。
- 🛠 **DSH 0.1.7 的两处数据面重写**：① 团队读——0.1.6 的 `agentTeams.remoteView` 三个 Remote 方法被上游删除，插件改为读 Lead Session 的 **`agentTeam` Session projection**（与 `subagentCatalog` 同源、推送式），删掉 `teams.view` 路由与 5 秒轮询；写路径保留两条路由（`createTask` / `updateTask`），拒绝从「返回联合」变为「抛 `TeamError`」，`TEAM_TASK_STALE_REVISION` 映射成 409 `team-conflict`。② 后台任务——见上一条。**修掉的真实故障**：0.1.7 上团队条从来不渲染（路由报 `remoteView is not a function`，页面静默无提示）。
- 🐛 **真机抓到的四个缺陷**（单测都绿的）：
  - 逐节点折叠按钮点了没反应——它被**自动**折叠的守卫卡住了（`isAutoFoldable` 要求非成员且是叶子），而按钮是**手动**触发，现在两种触发各有各的守卫；
  - 「待命」的卡片**从来不画**折叠按钮（chevron 的渲染条件写死成「已完成/出错」），现在「不在执行」即提供；
  - 认领任务后标签变「阻塞」——`ready` 的语义只是「待办且无未完成 blocker 可认领」，对所有非 pending 任务都是 false，现在收敛成唯一规则 `taskBlocked/taskStatusLabel/taskTone/taskDotState`；
  - 任务窗「完成」在队列中的任务上必失败——宿主状态机要求先认领，动作行现在跟随状态。
- 🎨 **窄屏与手机设置**：卡片/行距/字号按原生右侧栏的窄宽重新定档（内容包围盒居中、缩放夹取、平移边界、相位框配色、连线 stub 加粗、卡片高度预算重算）；设置页新增**手机**分组——窄屏（≤768px）时新任务页不再自动弹出、任务管理页默认走树状图。
- 📐 **基线**：`@deepseek-ai/dsh-*` 钉版与支持线**不变**（0.1.7-rc.1，peer `^0.1.7-rc.1`）。新增词条若干（含 `teamTaskClaim` / `tasksFoldIdle` / `taskWindowCreate` / `tasksStateProvisioning` 等）×20 份词典；设计文档见 [docs/plans/2026-09-14-tasks-graph-workflow-teams-design.md](docs/plans/2026-09-14-tasks-graph-workflow-teams-design.md)、[2026-09-27-tasks-graph-polish.md](docs/plans/2026-09-27-tasks-graph-polish.md)、[2026-09-27-floating-window-mobile-settings.md](docs/plans/2026-09-27-floating-window-mobile-settings.md)、[2026-09-27-agent-teams-dsh-0.1.7-adaptation.md](docs/plans/2026-09-27-agent-teams-dsh-0.1.7-adaptation.md)（含实施偏差与已知限制）。

### v0.20.0（开发线，**从未发布**）

> 🚫 **这一版没有发布到 npm**（npm 上 `latest` 仍是 v0.19.1）：它原本是 0.1.6-alpha.2 线的正式版，开发完成后被 0.21 线直接取代，所以下面这些变更实际随 **v0.21.1** 一起发布。原本的定位：仅支持 **DSH 0.1.6-alpha.2+**（peer 下限 `^0.1.6-alpha.2`，CI 钉 `@deepseek-ai/dsh@0.1.6-alpha.2`）。**这是一次破坏性变更版**：0.1.5-rc.* 用户请固定 `dsh-better-sidebar@0.19.1`。适配记录见 [docs/plans/2026-09-21-dsh-0.1.6-alpha.2-adaptation.md](docs/plans/2026-09-21-dsh-0.1.6-alpha.2-adaptation.md)。

- 🖥️ **终端交给 DSH 内置**：DSH 0.1.6 自带右列终端（`ui-sidebar-terminal`），所以插件删掉了整套自研终端——`pty-manager` / `agent-pty` / `pty-deps` / 8 个 `terminal_*` 工具 / xterm 视图与字体链接 / 跨会话固定终端，以及 `node-pty` 依赖、它的 `allowBuilds` 放行与安装脚本的 `-Repair` 模式。**注意**：模型因而失去跨调用持久的终端（只剩一次性 `bash` / `pwsh`）；上游 `@deepseek-ai/dsh-tool-terminal` 未被内置 bundle 挂载，需要时请自行在 profile 里启用。
- 🌐 **浏览器视图让给内置**：插件删掉 `BrowserView` / 沙箱状态条 / 嵌入性探测（含宿主 `browser.probe` 路由）与两个只配置自家 iframe 的设置项；**保留**聊天与界面的外链接管（按协议分流是宿主没有的能力），目标改为 DSH 内置的 `browser` tab 类型。
- 🧩 **产物行交回宿主**：DSH 0.1.6 把 `conversation.chat.turnTail` 从 chain 改成 list（上游有意让多个插件**追加**而非互相替换），插件原来的接管只能与内置产物卡重复，因此整体删除；点击行为不变（内置走宿主 `openFile` → 本插件编辑器）。代价是失去轮尾那一个「在文件树中显示」入口（树内右键仍在）。
- 🐛 **修复两个静默破坏**：`SidebarRightGuideEntry.id` 变成必填后，缺 id 会让**整个原生承载面静默空掉**（抛在 `ctx.inject` 回调里被吞）；`turnTail` 改 list 后原注册直接抛错、产物行失效。两处都已修好并加测试守护，同时补了注册失败的上报口。
- 🎨 **空白面板卡片对齐内置卡风格**：`.paneCard` 改用 DSH 指南胶囊那套配方（0.5px l4 描边 / 24px 圆角 / layer-1 填充 / 56px 下限 / 14×20 内边距），并加测试守护其几何、令牌化配色，以及不复制上游那套**未定义**的 `--dsw-alias-bg-l1/-l2` 拼写。
- 📐 **基线**：`@deepseek-ai/dsh-*` 全部钉 `0.1.6-alpha.2`，`dsh-code-runtime` 整包消失已移除，`diff` / `simple-icons` 作为 primitives 的新裸 import 提升进 devDependencies；`ui-primitives` 本版三处破坏（`IconSendOutline16` 下线、`TerminalBlockLabels.noExitCode` 新增、`ConnectionIndicator.reconnectLabel` 移除）同步适配。

### v0.19.1

> 📌 **正式版**（npm `latest`，无 prerelease 后缀）：钉版推进到 **DSH 0.1.5-rc.2**（npm `next`），**peer 下限仍是 `^0.1.5-rc.1`**——rc.2 的上游 delta 里没有任何触及本插件的面（零 `packages/api|host|session|agent` 变更，真实代码改动只有消息反馈弹窗、产物卡片 CSS 与 `CodeFileIcon` 的 SVG 数据拆分），因此 rc.1 用户无需升级 DSH 即可用本版。DSH 0.1.5-alpha.2 用户继续用 **v0.19.0-alpha.1**；0.1.2-rc.1 稳定线继续用 **v0.18.1**。

- 🎯 **适配 DSH 0.1.5-rc.2**：devDependency 钉版、CI 挂载车道与 `SIDEBAR_SERVICE_VERSION` 同步到 rc.2；插件侧**零代码改动**（上游 delta 未触及本插件，逐文件核对见 [docs/plans/2026-09-10-dsh-0.1.5-rc.2-adaptation.md](docs/plans/2026-09-10-dsh-0.1.5-rc.2-adaptation.md)——300 个变更文件里绝大多数只是各包 `package.json` 的版本号单行）。
- 🎨 **文件图标（#611）与内置 Tab 图标改为彩色**（#531 + #594 合并，实现按 rc.2 重做）：
  - **文件/文件夹图标走 DSH 官方图形**：回退链末端是宿主 `ui-primitives` 的 `FileTypeIcon`（48 类官方全彩代码/配置图形 + markdown/图片/PDF/Office/视频/文件夹的类目色板），插件**不再自带扩展名表，也不再需要图标懒加载 chunk**——`#429` 那份 563 条彩色数据与 `lib/client-file-icons.js`（255 kB）连同 `fileIconTheme` 设置开关一并删除，彩色就是唯一形态（核心 bundle 因此只增 10 kB）。
  - **新增对外 `registerFileIcon` API**（能力 `'fileIcons'`）：按扩展名（`exts`）、精确文件名（`names`）、目录名（`folderNames`）注册自己的图标，优先级降序、同级按注册序；**注意**：宿主分类器覆盖任意路径，所以注册 `exts: []` 的 catch-all 会接管所有未具体命中的行。
  - **内置 tab 图标彩色**：文件 / 文件变动 / 任务管理 / 侧边对话 / 终端 / 浏览器 六个类型与 diff 视图的 glyph 换成彩色版本（颜色全部来自 `--dsw-alias-*` 令牌，皮肤照旧全覆盖）。
  - **原生右侧栏的 tab 芯片也带图标**：宿主的 tab 定义没有 icon 字段，但 `sidebar.right.pane.tab.title` 槽就是芯片内容——插件在该槽渲染「图标 + 标题」（编辑器 tab 带路径时显示该文件的图标），glyph 为 `aria-hidden`，芯片可访问名不变。
- 🛠 **CI 修复一：Windows lane 的真实超时**。`ci-windows` 在 2026-09-09/10 窗口内红了 8 次，其中 6 次是真起进程的用例撞上 vitest 默认 5000ms：`tests/agent-pty.spec.ts`（真起 PowerShell + ConPTY）与 `tests/install-powershell.spec.ts`（冷启 `powershell.exe` 实测 12.1s）现在各自声明 30s 预算，且 `vitest.config.ts` 的全局 `testTimeout` 从默认 5000ms 提到 **15s**（第一次真实 Windows 跑又在**第三个**文件上翻车：`tests/git.spec.ts:85` 耗时 9607ms——三个文件同一个根因，逐文件加超时是打地鼠）；`waitForTranscript` 的内层轮询预算从 5000ms 降到 15s，**内层预算必须小于外层**（原先是同一个 5000ms，结构性必然超时）。`ci-windows` 的 `Test` 改跑 `pnpm test:windows`（`--maxWorkers=2`），在 2 核 runner 上不再让真起进程的 spec 互相抢占。
- 🛠 **CI 修复二：挂载车道的 npm 安装**。`plugin-mount` 的 `npm install -g @deepseek-ai/dsh@<ver>` 曾 4 次失败（2 次 `ETARGET`、2 次 `JavaScript heap out of memory` exit 134）：钉版自身的传递依赖是浮动 `^` 范围，上游**分阶段发布**预发布版时（rc.2 于 09-10 的 14:43–14:57 逐包上线）npm 会组出 rc.1/rc.2 混合 peer 图（3062 条 ERESOLVE）。现在钉一个**已完整发布**的 rc.2（修 ETARGET）并加 `NODE_OPTIONS=--max-old-space-size=4096`（修 OOM）。中途试过 `--legacy-peer-deps`，被真实 CI 否掉：它跳过的正是全局安装必须提供的 peer，`dsh-app-boot` 在 boot 时 require 的 `@deepseek-ai/cordis-plugin-group` 是 peer 而非 dependency，加了它 CLI 直接 `ERR_MODULE_NOT_FOUND`。

### v0.19.0

> 📌 **正式版**（npm `latest`，无 prerelease 后缀）：本版仅支持 **DSH 0.1.5-rc.1+**（peer 下限 `^0.1.5-rc.1`，CI 钉 `@deepseek-ai/dsh@0.1.5-rc.1`）。DSH 0.1.5-alpha.2 用户请继续用 **v0.19.0-alpha.1**（npm `alpha` 标签仍指向它）；0.1.2-rc.1 稳定线继续用 **v0.18.1**。

**✨ 新功能**

- 📝 **新建标签页列表恢复可选说明**（#613）：DSH 0.1.5-rc.1 让 `SidebarRightGuideEntry.description` 回归（可选），插件随之恢复 `TabDescriptor.description`，六个内置类型各写回一条说明（原生指南的 文件 / 文件变动 / 任务管理 / 侧边对话 / 终端 / 浏览器 六行都带上它），`guideDesc*` 词条回到 20 份词典。**宿主的原生指南只在列出的条目 ≤ 4 条时渲染说明**（更长的列表是整列丢弃，不是截断），而插件默认贡献 6 个 guide 条目——因此默认组合下说明不渲染，只有在插件设置页关掉足够多的 tab 类型、把 guide 压到 ≤ 4 条时才会出现。未声明说明的条目仍是「图标 + 标题」单行（插件不补通用兜底句）。

**🐛 修复**

- 无。rc.1 相对 alpha.2 的 delta 很小（373 个变更文件，绝大多数是上游各包版本号、原生右侧栏预览 UI 打磨与测试快照），除上述说明字段回归（并附带上游 `files` 类型改用自己的彩色文件夹图标作指南字形）外，没有需要插件适配的变更。

**🧰 CI 与内部**

- 基线推进到 **DSH 0.1.5-rc.1+**（#613）：peer 下限、devDependency 钉版、CI 挂载车道与 `dsh.plugin.json` 的 `engines.dsh` 同步（rc.1 在 npm 上同时是 `latest` 与 `next`）。
- 明确未变、不必再核：全局主面板模型（`main` 槽 / `sidebar.panellist` / `ctx.layout` / 根级 `rightbar` + `rightbar.session`，插件仍不接入）、文件地址语法（`packages/util/workspace-path` 只动了版本号）、原生 tab 体宿主契约（`.paneBody` 仍是有确定高度的块级滚动容器）、core / agent / session / subagent 宿主 API 与 `ui-primitives` 导出面（仅 CodeBlock 渲染变化）。
- `@deepseek-ai/dsh-client-ui-primitives@0.1.5-rc.1` 仍不声明 `dependencies` 而 bundle 仍裸 import `anser` / `shiki` / `@shikijs/langs/*` / `mdast-util-*` / `micromark-*` / `katex`——上一版提升进 devDependencies 的那组包因此保留，不得回退。
- 真机验证（DSH 0.1.5-rc.1 + 插件 0.19.0）：门禁 `typecheck` / `lint` / `check:consumer-types` 全绿，单测 **124 files · 1296 passed · 9 skipped**，`pnpm peers check` 干净；挂载冒烟对真实 rc.1 **7 passed**（含 tab 体填充断言，以及新增的「指南 ≤4 条时说明才渲染」断言）；本地 3080 实测：guide 六行仍是「图标 + 标题」（6 > 4，说明按上游规则不渲染；上游把胶囊 `min-height` 从 48px 调到 56px），文件树点击 `AGENTS.md` 落到插件编辑器（CodeMirror 就绪），sidechat 输入框贴底（宿主盒 962px == 面板体 962px，composer 底边距 8px），底部工作台与中心列左右边完全重合，`pageerror` 0（控制台仅有第三方 `dsh-tauri-worktree` 的 `/api/dsh-worktree/attach` 500，与本次改动无关）。

### v0.19.0-alpha.1

> 🧪 **alpha 通道**（npm dist-tag `alpha`，安装 `dsh-better-sidebar@latest`）：本版仅支持 **DSH 0.1.5-alpha.2+**（peer 下限 `^0.1.5-alpha.2`，CI 钉 `@deepseek-ai/dsh@0.1.5-alpha.2`）。0.1.5-alpha.1 请继续用 **v0.19.0-alpha.0**；0.1.2-rc.1 稳定线用 **v0.18.1**（npm `latest`）。

**✨ 新功能**

- 🪟 **每个 tab 体都填满面板**（#609）：原生右侧栏的 tab 体宿主是「有确定高度的块级滚动容器」而非 flex 容器，此前插件各 tab 的根只写 `flex: 1`，在块容器里塌成内容高度——侧边对话的输入框因此贴不到面板底（转录一长就被推出可视区）。现在 native 适配层统一给每个 tab 体包一层 `height: 100%` 的列 flex 宿主，插件全部 tab（含第三方 `registerTab` 注册的 descriptor）恢复与底部工作台一致的填满语义。

**🐛 修复**

- 🧭 **跟随 DSH 0.1.5-alpha.2 的文件地址语法**：`fileAddressFor` 一律产出 session 作用域地址、绝对路径保留前导 `/`；`parseFileAddress` 改为前缀解析并忽略 `?`/`#` 后缀。
- 🪟 **底部工作台的中心列定位跟随 alpha.2 全局面板改动**：`conversation` 槽改为根级 `main` keyed 槽下的 `main.conversation`，定位器改认新 key 并跳过 `display: contents` 槽宿主（alpha.1 的旧 key 仍兼容）。

**🧰 CI 与内部**

- 基线推进到 DSH 0.1.5-alpha.2（#609）：peer 下限、22 个 devDependency 钉版、CI 挂载车道与 `dsh.plugin.json` engines 同步；`pnpm peers check` 干净（按 §3-9 补提 `dsh-session-persistence` 传递 peer）。
- **移除 `TabDescriptor.description`**：alpha.2 的原生指南条目不再渲染第二行（改为「图标+标题」胶囊），该字段与 6 个 `guideDesc*` 词条（20 份词典）一并下线；新建标签页的默认页改由注册表选（恰好 1 个指南条目则直接打开它）。

### v0.19.0-alpha.0

> 🧪 **alpha 通道**（npm dist-tag `alpha`，安装 `dsh-better-sidebar@latest`）：本版仅支持 **DSH 0.1.5-alpha.1+**（peer 下限 `^0.1.5-alpha.1`，CI 钉 `@deepseek-ai/dsh@0.1.5-alpha.1`）。0.1.2-rc.1 稳定线请继续用 **v0.18.1**（npm `latest`）。

**✨ 新功能**

- 🖥️ **接入 DSH 原生右侧栏**（#604）：右列改为 DSH 自己的右侧栏——插件的 7 个 tab 类型全部注册成原生 tab 类型 + 原生 tab 体；聊天里的文件打开统一走 `ctx.sidebarRight.openResource(dsh-resource://file/…)`；`editor` 类型以 `extension` 优先级认领文件资源（压过内置文本预览）并接管内置「文件」页 kind（注销即复位）；跨会话打开在目标会话未上屏时排队重放。
- 🧩 **退役插件自绘右侧面板与自由窗口**（#605）：右列归 DSH 后，插件只保留底部工作台（单分栏树、随会话持久化），开合按钮注册进 DSH 会话头 utilities 槽；浮窗 API（`floats` / `floatTab` / `dockFloat` / `raiseFloat` / 右键「移动到自由窗口」）、`features` 里的 `'floatWindows'`，以及 `openByDefault` / `defaultWidthPercent` / `changesDiffFloat` 三个设置项一并删除（旧持久化文档里的 `floats` 字段被忽略，不影响加载）。
- 🔗 **适配 DSH 0.1.5 宿主契约**（#603）：`assistant/chunk` 事件删除 → 实时增量改由 `agent/assistant-stream` 帧折叠（侧边对话转录的 `live` 字段）；`sessionPersistence.inspect` 删除 → 冷会话读取改走 `open(id,'read')`；会话头 `version` 用 `SESSION_FORMAT_VERSION`。

**🐛 修复**

- 侧边对话转录 / `jobs.output` 回放 / fork 继承等 8 处会话事件读取跟随 0.1.5 契约；自定义种子补齐 fork 标记对，避免继承父会话未领取的 inbox 输入。

**🧰 CI 与内部**

- 真机挂载冒烟门禁钉 0.1.5-alpha.1，e2e 增加「展开原生栏 → 经引导页逐个打开插件 tab 类型」的巡检；typecheck / lint / 单测 / 挂载车道全绿。

### v0.19.0（未发布）

- 🎨 **可选彩色图标主题**：设置页「文件 → 文件图标」可在**内置单色**与**彩色品牌图标**之间切换——彩色主题含 563 条规则（218 扩展名 + 197 精确文件名 + 148 目录名，如 `.tsx → React`、`package.json → npm`、`node_modules` 着色），数据在**懒加载 chunk**（`lib/client-file-icons.js`）里，只有选中时才下载，默认关闭时启动零开销。数据源自 [#429](https://github.com/omdsh-dev/DSH-better-sidebar/pull/429)（@fenter）。
- 🎨 **文件图标多样化 + 对外图标注册 API（[file-icons.tsx](./src/client/file-icons.tsx)）**：文件树与编辑器文件 tab 不再是单一 `VscFile`——markdown / 图片媒体 / PDF / JSON / 40+ 代码扩展 / 配置 / 数据库 / lock / 压缩包各有专属 glyph（VSCodicons 单色 `currentColor`，遵循皮肤契约），未知扩展回退通用图标。`ctx.betterSidebar` 新增 `registerFileIcon`（`features` 含 `'fileIcons'`）：按扩展名 / 精确文件名（`names`）/ 目录名（`folderNames`）注册自定义图标（彩色 ReactNode 亦可，颜色责任在注册方），`exts: []` 为全局默认（只兜内置 glyph 没认领的扩展，不吞掉内置多样性），保留扩展名 `'folder'` / `'folder-open'` 可换目录行图标；`fileIcon` / `folderIcon` 为权威解析器（完整回退链 + 逐工厂崩溃隔离），注册/注销即时生效。接入示例见[外部插件指南 §7](./docs/external-plugin-guide.md)。

### v0.18.1

> 📌 **正式版**（npm `latest`）：DSH 基线不变（**0.1.2-rc.1+**，peer 下限 `^0.1.2-rc.1`）——本版是 v0.18.0 之后的增量发布：变更面板预览能力增强、文件树可写，以及五项修复。

**✨ 新功能**

- 📄 **变更面板操作预览增强**（#499）：`.md` 阅读模式（含 mermaid 渲染）、`.html` 与 `.pdf` 内嵌渲染预览；diff 语法高亮扩展到 mjs/cjs/mts/cts、CSS/SCSS/Less、HTML/XML/SVG/Vue、GraphQL、JSONC/JSON5；新增**密钥脱敏**层（预览默认开启，面板头部可切换）
- 🗂️ **文件树重命名 / 删除**（#550）：行内重命名 + 确认式删除，右键菜单减重与子菜单视口钳制
- 🧩 **插件目录名与 shell 预设文案词典化**（#535）：跟随宿主语言

**🐛 修复**

- 🔀 **git diff 折叠上下文真实展开**（#576，修复 #577）：折叠行此前显示「n 行…点击展开」却点不动（`-U3` 裁剪使 gap 段没有行文本）；现按需经 `git.show` 拉取两侧完整内容切片填充，带加载 / 失败降级三态与请求去重；顺带修复该路由的 `rev:path` 寻址（此前恒返空）
- 💬 **侧边对话种子不再继承父会话未领取的 inbox 消息**（#562）：补 fork 标记对，消除「上下文很长时侧边对话先把之前的 User 消息发出去」的幽灵消息
- 🖼️ **Markdown 分栏渲染器内的本地图片**（#569）：改写为可访问 URL，不再 404

**🧰 CI 与内部**

- ESLint flat config 接入 CI 与 Makefile（#536）、Makefile 命令面规范化（#526）、e2e 脚本加固（#527）、共享组件测试工具收敛样板（#524）
- 重构：Sidebar.tsx 按关注点拆分（#542）、四处轮询习语收敛到 `use-polling`（#541）、删除 rc.7 宿主的 `__DSH_MODULES__` 回退路径（#540）、One Dark/Light 语法色板单源化（#534）、重复实现收敛与死代码清理（#525）

### v0.18.0

> 📌 **正式版**（npm `latest`）：本版仅支持 **DSH 0.1.2-rc.1+**（peer 下限 `^0.1.2-rc.1`）；不再支持 0.1.0-rc.8 ~ 0.1.1-rc.2——DSH stable 用户请固定安装 `dsh-better-sidebar@0.17.1`，停留在 0.1.2-alpha.x 的宿主继续用 `dsh-better-sidebar@latest`（v0.18.0-alpha.0）。

**✨ 新功能**

- 🌿 **「文件变动」统一 tab**（#475）：Git 视角（真 diff / 历史 / 暂存·提交·还原 / worktree·子仓库选择）与本轮文件视角（模型读/写/编辑实时追踪）双视角合一；统一 diff 渲染（改蓝配对 + 行内字符级高亮 + 语法着色 + 上下文折叠）、底部可拖拽预览面板、一键展开独立 diff tab
- 💬 **侧边对话渲染升级**（#486）：主对话级 Blocks 结构、turn 用量尾标、断线重连横幅
- ⚙️ **工作区路径围栏开关**（#458）：新增 `workspaceFence` 声明式设置键，工作区外路径 403 时错误面一键关闭并指引

**⚡ 性能**

- 🚀 **核心包 -45%**（#489）：19 个非中英词典 chunk 懒加载、渲染稳定化（转录行复用 / tree Sets / 批量 drag）、启动与轮询开销削减（单次 settings fetch、每 tick 单 git 进程）；新增 perf 测量 lane；顺带修复底栏拖拽把面板宽度泄漏进宿主布局、原生左栏突跳的 bug
- 📉 会话列重复 DOM 查询削减（#456）

**🐛 修复（节选）**

- ✏️ 编辑器 / Markdown：SSH 远程链接客户端打开（#522）、预览/编辑切换保持阅读位置（#467）、预览隐藏 YAML frontmatter（#394）、TOC 外点关闭与层级修复（#461）、@-引用保留 basename（#417）
- 💻 终端 / 平台：Windows 自定义 shell 解析（#503）、resize 失败容错（#428）、字体解析兜底等宽（#366）、WSL 会话 Linux 绝对路径（#455）、Windows Explorer reveal 保留选中（#508）
- 🗂️ 布局 / 状态 / 文件树 / 对话：桌面 shell 布局与侧卡片共存（#398）、窄屏自动激活不强制抽屉（#373）、自由窗口 id 恢复冲突（#385）、窗口聚焦自动刷新文件树（#469）、引用提示固定行尾（#509）、划选弹窗关闭与草稿插入锚定（#427）、折叠态开关组对齐（#361）、旧引擎滚动跳变兼容（#448）、旧版 Git worktree 列表（#454）

**🧰 CI 与内部**

- Windows CI 车道（#520）、Makefile 命令面规范化（#526）、e2e 脚本加固 + 聚合双挂载回归（#527）、共享组件测试工具收敛样板（#524）、重复实现收敛与死代码清理（#525）

**🌐 生态收录**

- 新收录 10+ 插件：dsh-better-sidebar-icons（#441）、dsh-sidenote（#451，原 dsh-sidechat #470）、dsh-github-workbench（#410）、dsh-bilingual-reader（#379）、dsh-server-deck（#413）、dsh-md-export（#405）、dsh-code-nav（#404）、dsh-suhuang-scroll（#392）、dsh-better-overleaf（#370）等（均含 18+ 语言 i18n 补齐）

<details>
<summary><b>历史版本（v0.12.0 – v0.15.2）</b></summary>

### v0.19.0-alpha.0（0.1.2-alpha.5 适配，未发布，内容并入 v0.18.0）

> 🧪 **alpha 通道**：本版仅支持 **DSH 0.1.2-alpha.x**（peer 下限 `^0.1.2-alpha.5`，npm dist-tag `alpha`）。该版本号当时未单独发布，内容已并入 **v0.18.0** 正式版；v0.19.0-alpha.0 这个号后来被 0.1.5 适配线复用（见上）。

- 🔗 **适配 DSH 0.1.2-alpha.5（npm 已发布，`alpha` dist-tag）**：CI 挂载门禁钉版、`dsh.plugin.json` engines 下限与 `@deepseek-ai/*` peer / devDependencies 基线升至 0.1.2-alpha.5（真机挂载冒烟 14/14 验证）。`dsh-client-locale` 上游停在 0.1.2-alpha.3 未发新版，其 peer 下限 / devDep 保持并天然兼容 alpha.5 运行时（`pnpm peers check` 零失配，无需新增提升传递 peer）。代码适配了 alpha.4 的兼容性标记改动——`Session.events` 属性移除，迁移到按需读 API `snapshotEvents()`（sidechat 转录 live 读、fork 继承、`jobs.output` 回放、subagent 活跃度共 8 处），新建线程 meta 中宿主已删的 `seedLength` 一并移除；alpha.4 其余变化（双向 `send_message`、自定义模型发现复用 Profile 请求头、`SessionSeq`/`SessionLogOffset` 强类型）与 alpha.5（升级启动修复）经核实不触及本插件其余表面。

### v0.18.1-alpha.0

> 🧪 **alpha 通道**：本版仅支持 **DSH 0.1.2-alpha.x**（peer 下限 `^0.1.2-alpha.3`，npm dist-tag `alpha`，安装 `dsh-better-sidebar@latest`）。该版本号未单独发布，内容已并入 **v0.18.0** 正式版。

- 🔗 **适配 DSH 0.1.2-alpha.3（npm 已发布，`alpha` dist-tag）**：CI 挂载门禁钉版、`dsh.plugin.json` engines 下限与 `@deepseek-ai/*` peer / devDependencies 基线升至 0.1.2-alpha.3（真机挂载冒烟 14/14 验证）。逐点核查了 alpha.2 → alpha.3 全部 117 个 commit：插件依赖的宿主契约（token 鉴权、斜杠 RPC、`MarkdownText` labels、`sidechat.events` 所依赖的事件流与持久化 API、`SettingsNamespaceInput`、`SUBAGENT_DESCRIPTOR_VERSION`（仍为 3）、`dsh-client-store`、profile 加载器、node-pty 钉版）均无变化，无需代码适配；alpha.3 的破坏性改动（`BeginSubmissionInput.mode` 必填、subagent 错误码改名 `attachment-invalid`、SQLite 持久化后端移除、投影 change feed 收紧为 identity-gated）经核实均不触及本插件。

### v0.18.0-alpha.0

> 🧪 **alpha 通道**：本版仅支持 **DSH 0.1.2-alpha.x**（peer 下限 `^0.1.2-alpha.2`，npm dist-tag `alpha`，安装 `dsh-better-sidebar@latest`）；不再支持 0.1.0-rc.8 ~ 0.1.1-rc.2——stable DSH 用户请用 v0.17.1（npm `latest`）。

- 🔗 **适配 DSH 0.1.2-alpha.2（npm 已发布，`alpha` dist-tag）**：CI 挂载门禁钉版与 `@deepseek-ai/*` devDependencies 基线升至 0.1.2-alpha.2（真机挂载冒烟 14/14 验证）。适配点：`dsh-settings` 移除运行时导出 `settingsNamespace`（命名空间改为编译期校验，宿主侧直接传常量）；`dsh-subagent` 描述符版本 2→3（由宿主包盖章，测试断言跟随 `SUBAGENT_DESCRIPTOR_VERSION` 常量）；`SessionEvent.ignorable` 恢复与 Remote 网关 `RemoteError` 封装经核实对本插件无破坏。
- 🐛 **修复 DSH 0.1.2-alpha.1+ 上侧边对话转录空白**：转录轮询此前仍走 alpha.1 已移除的 `ctx.connection.api`（错误被静默吞掉，tab 永远渲染空转录），现改由插件自有 `sidechat.events` 路由供给（活线程读内存事件日志、冷线程读会话持久化，`afterSeq` 增量拉取，[sidechat-routes.ts](./src/sidechat-routes.ts)）。
- 🧹 **删除对 0.1.1-rc.x 及更早的兼容层**：e2e 宿主 RPC 从点分/斜杠双方言收敛为斜杠单方言（token URL 必选，[host-protocol.ts](./tests/e2e/host-protocol.ts)）；`MarkdownText` labels 收敛为嵌套单形状（[markdown-labels.tsx](./src/client/markdown-labels.tsx)，不再双 prop 名）；peerDependencies / devDependencies / `dsh.client.inject` / chunk externals 白名单四处同步清除已消亡的 `@deepseek-ai/dsh-client-runtime`。

### v0.17.1

- 🔗 **DSH 0.1.2-alpha.1 适配（双版本兼容）**：DSH 0.1.2-alpha.1 的 Remote gateway、一次性 token 浏览器鉴权与 `MarkdownText` labels 契约变更已全量适配，插件在 0.1.0-rc.8 ~ 0.1.1-rc.2 与 0.1.2-alpha.1 上一致工作（后者经 GitHub tag 源码构建的真机挂载冒烟 14/14 验证；alpha.1 至今未发布 npm，CI 钉版已在 v0.18.0-alpha.0 升至 npm 发布的 0.1.2-alpha.2）。要点：`MarkdownText` 四个渲染点统一改走双形状 labels helper（[markdown-labels.tsx](./src/client/markdown-labels.tsx)），修复 alpha.1 上 markdown/mermaid 预览的 `reading 'code'` 崩溃；e2e 冒烟双协议化（token URL 换 cookie、`/api` 斜杠端点 + 按参数名包装 args，[tests/e2e/host-protocol.ts](./tests/e2e/host-protocol.ts)）；移除已在 0.1.2-alpha.1 消亡的 `@deepseek-ai/dsh-client-runtime` peer

### v0.16.1

自 v0.16.0 以来的全部更改：

**🐛 修复**

- 🧊 **Git 面板卡死 + 重启死循环**（[#376](https://github.com/omdsh-dev/DSH-better-sidebar/pull/376)，修复 [#369](https://github.com/omdsh-dev/DSH-better-sidebar/issues/369)）：开启「源代码管理」面板可能整页冻结、重启后自动恢复冻结状态且无法退出——三层无上限操作叠加所致，现已全部设界：**① status 截断**——`git status --untracked-files=all` 响应上限 2000 条（超限置 `truncated`，面板显示截断提示，对齐 `fs.read` 截断语义；worktree 变更计数同步有界），海量未跟踪文件不再冻结浏览器主线程；**② 仓库发现限界**——cwd 非 Git 仓库（如家目录）时不再对每个可见子目录串行无界探测：探测超时 30s→5s、子目录探测上限 200 个、并发请求共享同一次扫描并按 60s TTL 缓存，家目录不再引发 `git rev-parse` 进程风暴；**③ 重置逃生通道**——带 `?dsh-sidebar-reset` 打开页面即丢弃持久化布局（含共享宽度）从默认布局启动，即使原页面已卡死也能自救，移除参数后恢复持久化；`statusTruncated` 文案同步全部 19 个词典

### v0.16.0

自 v0.15.2 以来的全部更改：

**✨ 新功能**

- 🪟 **自由窗口**（[#354](https://github.com/omdsh-dev/DSH-better-sidebar/pull/354)）：把标签栏的任意 tab（内置或插件注册）**拖到主会话区域**——会话列出现虚线提示浮层，松开即成为悬浮窗口（默认 390×780，手机竖屏比例，创建时按视口钳制后居中于松点）；窗口支持头部拖动移动、右下角 SE 缩放（≥320×200）、点击任意处置顶、头部右键「回到侧边栏 / 关闭」、X 走 `closeTab` 正常关闭生命周期（释放终端等）；拖到侧边栏 pane 上时该 pane 高亮、松开即**停靠**合并回该 pane；`floats` 随会话持久化（刷新原样恢复，宽容 sanitize + 几何钳入视口）；服务语义：`features` 新增 `'floatWindows'`——`openTab` 的 dedupe/id 聚焦命中浮动 tab = **置顶窗口**（不重复开、不展开面板），`closeTab` / `activateTab` 对浮窗正常关窗 / 置顶并照常触发回调，浮窗内 tab `visible` 恒 true，agent 终端 reconcile 覆盖浮窗；tab 内容复用常规渲染、插件 tab 与 pane 完全同契约；附带文件二级页面 8px 网格间距规整（[设计文档](docs/plans/2026-08-23-free-window-design.md)）
- 📂 **模型主动打开（`sidebar_open` 工具）**（[#353](https://github.com/omdsh-dev/DSH-better-sidebar/pull/353)）：侧边栏新增全局设置 `agentOpenTools`（**默认关闭**），开启后向模型注入**一个**工具——模型可在调用方会话的侧边栏打开本地**文件**（editor tab，按 path 去重）、**文件夹**（全窗树窗口，以该目录为根，`meta.dir`）与 **HTTP(S) 网页**（browser tab，URL 预填）；关闭设置即注销工具并清空未投递队列，已打开 tab 保留；非激活会话的打开排队、下次可见时重放（`/sidebar/ws/agent-opens` 推送，同一 trust fence）；无新增公共 API、不改变 `BetterSidebarService`（[设计文档](docs/plans/2026-08-23-agent-open-tools-design.md)）
- 📝 **Markdown README 级内嵌 HTML + 目录大纲（TOC）**（[#360](https://github.com/omdsh-dev/DSH-better-sidebar/pull/360)）：Markdown 预览现在真实渲染**块级内嵌 HTML**——徽章墙 `<div align=center>`、`<details>` 折叠块内嵌 markdown、表格单元格 `<br/>`/`<sub>`/`<img>`、`<video>`/`<picture>` 全部经 DOMPurify 白名单消毒（`<script>` 等活性内容剥除、`<a>` 强制 `_blank rel=noopener`），本地媒体 src 重写为会话媒体路由；≥3 标题出现浮动**目录大纲**按钮，点击平滑滚动并自动展开折叠 `<details>`，HTML 段内标题同样收录；渲染器仍是宿主 `MarkdownText`（shiki / KaTeX / GFM 保留），纯 markdown（零 HTML）文档走原路径零回归（[设计文档](docs/plans/2026-08-24-markdown-html-toc-design.md)）
- 🌏 **第三语言覆盖（19 语言）**（[#339](https://github.com/omdsh-dev/DSH-better-sidebar/pull/339)）：接入可选 peer `@huanlin/dsh-plugin-better-locale`——ja / de / fr / pt / ko / ar / hi / id / tr / vi / th / ru / it / nl / sv / pl / zh-HK / zh-TW / zh-MO 全量词典（每种约 340 keys）；覆盖**借用 DSH 英文槽位**（DSH active=en 时生效，zh 下完全惰性、界面不混语言）；19 语言词典同时注册进 better-locale，外部 `ctx.locale.lookup('betterSidebar', key)` 调用者同样可拿覆盖文本；未安装时 `ctx.get('betterLocale')` 为 undefined、整段 no-op，zh/en 行为不变
- 🌿 **Git 多仓库选择 + linked worktree 变更发现**（[#326](https://github.com/omdsh-dev/DSH-better-sidebar/pull/326) [#285](https://github.com/omdsh-dev/DSH-better-sidebar/pull/285)）：会话 cwd 是工作区容器（非 Git 仓库）时自动发现直接子仓库并显示**仓库选择器**——status / 分支 / 历史 / diff / 暂存 / 提交 / 还原 / cherry-pick / 文件打开全部按所选仓库线程化；linked worktree 的变更发现与按工作树操作（含延迟分页响应的事务一致性），并拒绝过期 / 可修剪的 worktree 命令目标、对单库存取失败降级
- 🖥️ **浏览器本地回环允许清单**（[#365](https://github.com/omdsh-dev/DSH-better-sidebar/pull/365)）：新增侧边卡设置 `browserAllowedLoopback`（逗号分隔 host 或 host:port；裸 host 匹配任意端口、带有端口精确匹配）——显式信任的本地开发服务器（如 Vite）可导航，并额外获得 iframe `allow-same-origin` 令牌（模块 / HMR / fetch 管线需要真实 origin，否则白屏）；页面相对 GUI 与其他站点仍是跨源；服务端 `browser.probe` 镜像同一允许清单，本地服务器不再被误拒
- 📝 **编辑器 Vue + 28 种 legacy 语言语法高亮**（[#202](https://github.com/omdsh-dev/DSH-better-sidebar/pull/202)）：`.vue` 映射 `@codemirror/lang-vue`（template / script / style 按 `lang` 属性分派、`<style lang="scss">` 预处理器）；零新依赖用 legacy-modes 补齐 scss/sass/less/stylus/ruby/lua/perl/r/dart/scala/groovy/powershell/diff/protobuf/cmake/pug/tcl/haskell/clojure/erlang/julia/pascal/vb/vhdl/stex/objectivecpp；语言工厂抛错降级纯文本（console.warn），不再炸编辑器；`.v` / `.m` 跨语言歧义故意不映射
- 🔄 **编辑器预览刷新三件套**（[#215](https://github.com/omdsh-dev/DSH-better-sidebar/pull/215) [#228](https://github.com/omdsh-dev/DSH-better-sidebar/pull/228)，修复 [#167](https://github.com/omdsh-dev/DSH-better-sidebar/issues/167)）：文本预览新增**手动刷新**按钮；编辑保存后切回预览自动重载（dirty 时抑制，草稿不丢）；预览模式下保存成功边沿自动重载；移除自动轮询与 `fs.stat` 版本端点（后台 API 零流量）
- 🖼️ **Markdown 本地 / 相对图片**（[#292](https://github.com/omdsh-dev/DSH-better-sidebar/pull/292)）：`![alt](./img.png)`、`/cwd/img.png` 与引用式 `[id]: url` 目标重写为 `/sidebar/file` 媒体 URL（会话 cwd 边界不变）——预览不再只显示 alt 文本
- ➕ **推荐插件目录新增 ego-browser**（[#340](https://github.com/omdsh-dev/DSH-better-sidebar/pull/340)）：`@dsh-external/ego-browser` Agent 浏览器 Tab（会话侧边栏自动注册本机浏览器页，无 better-sidebar 时回退浮动浮窗）；描述词典 19 语言补全（[#371](https://github.com/omdsh-dev/DSH-better-sidebar/pull/371)）

**🐛 修复**

- 🛒 **DSH 市场受管安装兼容**（[#338](https://github.com/omdsh-dev/DSH-better-sidebar/pull/338)）：移除 `peerDependencies` 里的公开版 `cordis`（市场预览硬拒依赖字段出现 `cordis`，optional 无效）——npm 包满足 [dsh-community-market 安装规范](https://github.com/anywhere-labs/deepseek-harness-desktop/blob/master/dsh-community-market/docs/install-and-uninstall.zh.md)，dshfind / 1024Store 目录里的条目重新获得 `repository_backlink` 验证目标，可直接从 Desktop 市场受管安装
- 🔤 **类型基底迁移到 `@deepseek-ai/cordis`**（[#338](https://github.com/omdsh-dev/DSH-better-sidebar/pull/338)）：`Context` = 真实 vendored cordis Context 与结构化服务面的**交集**，`ctx.betterSidebar` 类型合并改挂 `@deepseek-ai/cordis`，公开版 cordis 不再被依赖。**消费者迁移**：`import type { Context } from 'cordis'` 改为 `import type { Context } from '@deepseek-ai/cordis'`（`import type {} from 'dsh-better-sidebar'` 的类型合并方式不变）；未使用该导入的插件无影响
- 🧩 **插件树内 `ctx.betterSidebar` 读取全面修复**（[#357](https://github.com/omdsh-dev/DSH-better-sidebar/pull/357)，修复 [#356](https://github.com/omdsh-dev/DSH-better-sidebar/issues/356)）：npm 安装的 DSH 0.1.1-rc.x（web bundle）下侧边栏页面每次加载即崩（`cannot get property "betterSidebar" without inject`）——26 处内部直读 `ctx.betterSidebar` 改走 `ctx.get('betterSidebar')`（root reflect store 解析，不受 fiber 链影响）；外部消费者 `inject: ['betterSidebar'] + ctx.betterSidebar` 契约不变
- 🔐 **文件 API 会话工作区边界**（[#345](https://github.com/omdsh-dev/DSH-better-sidebar/pull/345)，修复 [#328](https://github.com/omdsh-dev/DSH-better-sidebar/issues/328)）：`fs.tree / fs.read / fs.write` 的 workspace 越界访问修复；媒体、HTML 预览与上传统一 real-path 符号链接校验；新增绝对路径 / 符号链接 / 上传 / 嵌套 Git 会话回归测试
- 🪟 **面板宿主层级与视口裁剪**（[#330](https://github.com/omdsh-dev/DSH-better-sidebar/pull/330) [#278](https://github.com/omdsh-dev/DSH-better-sidebar/pull/278)，修复 [#277](https://github.com/omdsh-dev/DSH-better-sidebar/issues/277)）：面板宿主层 z-index 40→25——低于 DSH cordis 动态插件面板 30，工作台不再遮挡 cordis 清单 / 审批面（AppFrame 20 之上、100+ 浮层之下）；宿主 `overflow: hidden` 裁剪视口边缘，收起的面板不再把文档撑出双向滚动（实测 `scrollWidth` 2289→1672 / `scrollHeight` 1280→1032，任意皮肤）
- 📐 **布局推挤加固**（[#310](https://github.com/omdsh-dev/DSH-better-sidebar/pull/310) [#130](https://github.com/omdsh-dev/DSH-better-sidebar/pull/130) [#180](https://github.com/omdsh-dev/DSH-better-sidebar/pull/180)）：对话列补 `min-height: 0` + `overflow: hidden` + `overflow-wrap: anywhere`（长不可断 URL / OAuth 链接不再把 composer 与左侧设置按钮挤出视口）；layout-push effect 拆「仅设置 + 仅卸载移除」并按 `panelOpen` 门控宽度 push——右栏关闭时拖底部高度不再挤压对话区、松手瞬间不再整页右铺再回弹；`useLayoutEffect` 消除跨 paint 全宽闪帧；松手 flush 最终帧 + `centerRect.right` 同步提交；底部高度按 `viewportHeight - PANEL_MIN` 封顶；拖拽手柄拖动中不再高亮
- 📱 **移动端无会话状态说明 + 1px 溢出修复**（[#254](https://github.com/omdsh-dev/DSH-better-sidebar/pull/254)）：无会话时开关改用 `aria-disabled` 保持不可执行语义、同时允许触摸 / 键盘聚焦显示「选择一个会话以使用侧边栏」提示；panel 改 `border-box`——移动端 `100vw` 含左边框，不再产生 1px 横向溢出
- 📏 **侧边栏宽度跨会话共享**（[#36](https://github.com/omdsh-dev/DSH-better-sidebar/pull/36)）：面板宽度是布局偏好而非会话内容——「最后一次拖拽胜出」写入全局 `dsh-sidebar:v1:width`，缓存会话切换与新建会话即时跟随；无全局键（首次运行 / 旧会话）时行为逐字节不变
- 🧹 **会话删除立即关闭该会话终端**（[#130](https://github.com/omdsh-dev/DSH-better-sidebar/pull/130)）：新增 `PtyManager.closeSession()` + 订阅 DSH `session/disposed`——删除会话不再等 30s 重连宽限到期（agent 终端由 agent 生命周期管理，不受影响）
- 🔍 **文件名搜索跳过噪声目录**（[#342](https://github.com/omdsh-dev/DSH-better-sidebar/pull/342)）：`node_modules` / `.pnpm-store` / `.yarn` / `.turbo` / `.next` / `dist` / `build` / `coverage` 等黑名单（小写不敏感，`.git` 仍跳）——超大依赖树不再耗尽 10 万访问预算提前 `truncated`，`docs/` 等后序目录里的真实文件能搜到；不引入 `.gitignore` 语义，保持「文件名查找」
- 📝 **mermaid 全局错误渲染抑制**（[#341](https://github.com/omdsh-dev/DSH-better-sidebar/pull/341)）：开启 `suppressErrorRendering`——非法图表不再把大错误 SVG 注入 `document.body`；组件级错误回退与源码展示保留
- 🖥️ **终端 Nerd Font 图标字体回退**（[#190](https://github.com/omdsh-dev/DSH-better-sidebar/pull/190)）：starship / powerlevel10k 提示符的补充平面 PUA 图标（Nerd Fonts v3 Material 图标集）不再显示豆腐块——`withIconFontFallbacks()` 为胜出的基础字体追加 Nerd Font 图标族（插入首个通用族之前、按族名去重、过滤 CSS 全局关键字、不列彩色 emoji 字体）
- 🌐 **HTML 预览 UTF-8 声明**（[#193](https://github.com/omdsh-dev/DSH-better-sidebar/pull/193)，修复 [#170](https://github.com/omdsh-dev/DSH-better-sidebar/issues/170)）：`/sidebar/html` 响应带 `charset=utf-8`（无 `<meta charset>` 的中文片段不再乱码），保留原始文件字节
- 🧪 **trust-fence Origin 改按 hostname 比较**（[#182](https://github.com/omdsh-dev/DSH-better-sidebar/pull/182)）：Edge 151 把非默认端口 loopback 页面的 Origin 序列化为无端口形式——`http://127.0.0.1` 对 `Host: 127.0.0.1:3080` 不再 403（对齐 DSH 官方网关栅栏）；不同 hostname / opaque null origin 仍拒绝
- 🪟 **「在文件夹中显示」改为资源管理器揭示**（[#94](https://github.com/omdsh-dev/DSH-better-sidebar/pull/94)）：不再把目录当文件开进编辑器（`"..." is a directory`）——`revealInExplorer` 切到资源管理器 tab、面板折叠时自动展开、展开父目录并高亮滚动到本轮产出文件；产物行数据改读引擎 Turn deliverable（与 ui-deliverables 同源）
- 🖱️ **面板拖动布局闪烁**（[#180](https://github.com/omdsh-dev/DSH-better-sidebar/pull/180)）：右侧栏关闭时拖底部高度不再左移挤压对话区；松手瞬间不再整体右铺再回弹
- 🖥️ **PowerShell 安装脚本修复**（[#47](https://github.com/omdsh-dev/DSH-better-sidebar/pull/47)）：远程入口统一为「下载脚本 → 移除 UTF-8 BOM → 内存执行」，`-Version` / `-DryRun` 参数在 Windows PowerShell 5.1 下恢复生效（BOM 解析不再吃掉首行 `param(...)`）；安装前校验 `pnpm --version`（主版本 <10 时明确报错并以退出码 1 结束，不再写一半 profile）
- 🔄 **浏览器嵌入探测 GET 兜底**（[#69](https://github.com/omdsh-dev/DSH-better-sidebar/pull/69)）：HEAD 响应同时缺 CSP 与 X-Frame-Options 时回退 GET 重试一次——阿里云百炼等只在 GET 回头发嵌入策略的站点不再显示误导性「拒绝连接请求」，而是正确显示「该站点拒绝嵌入」面板 + 「在浏览器中打开」
- 🔧 **git 源安装修复 `unrun` devDependency**（[#336](https://github.com/omdsh-dev/DSH-better-sidebar/pull/336)）：tsdown 0.22 经 `unrun` 加载配置而 pnpm 11 不自动装 peer——git-hosted 安装的 `prepare` 不再报 `Failed to import module "unrun"`（npm tarball 不受影响）
- 🍃 **`ctx.effect` 严格化顺手修了 4 处**：拦截注册失败时 effect 体返回 `undefined` 改为 no-op disposer（vendored cordis 的 effect 契约要求返回 disposer，返回 `undefined` 属非法形状）

### v0.15.2

自 v0.15.1 以来的全部更改：

**✨ 新功能**

- 🗂️ **文件树「在应用中打开」子菜单**（[#334](https://github.com/omdsh-dev/DSH-better-sidebar/pull/334)）：文件树右键菜单新增「在应用中打开 >」子菜单——内置打开方式（资源管理器显示/选中、VS Code、Cursor、Zed），每行右侧图钉可固定为右键菜单顶层直达项（再点取消）；配置可选 SSH host 后 VSCode 系条目改用 `vscode-remote/ssh-remote+<host>/<path>` 协议打开，本地专用条目自动隐藏；支持自定义编辑器（名称 + URL 模板 `{path}` + 是否 VSCode 系，配置入口在 Files 卡片齿轮弹窗）。打开动作经新宿主路由 `POST /sidebar/api/open.external`（argv 数组 spawn，无 shell 注入）（[设计文档](docs/plans/2026-08-22-open-with-menu-design.md)）
- 📑 **Tab 右键菜单**（[#331](https://github.com/omdsh-dev/DSH-better-sidebar/pull/331)）：页签右键提供「关闭 / 关闭其他页签 / 关闭左侧页签 / 关闭右侧页签」，作用范围为当前 pane（标签组），无可关对象时置灰；仅打开菜单、不切换激活页签；批量关闭逐条走既有 `onClose` 路径，生命周期完整
- 📄 **Diff 文件默认折叠**（[#270](https://github.com/omdsh-dev/DSH-better-sidebar/pull/270)）：改动文件头部改为可访问的展开/折叠控件；识别出的源文件默认展开，测试 / 文档 / 生成文件 / lockfile 与未知类型默认折叠；保留现有 500 行上限
- 📖 **README 更新**：特性巡礼改为表格展示（每行两张图，节省空间）；社区补全微信群 / QQ 群二维码（[#325](https://github.com/omdsh-dev/DSH-better-sidebar/pull/325)，QQ 群 577011007）

**🐛 修复**

- 🪟 **空分栏清理**（[#268](https://github.com/omdsh-dev/DSH-better-sidebar/pull/268)）：持久化的 split pane 在临时 diff tab 被清理后遗留全尺寸空分栏——`sanitizeState` 现在同时修剪空的 split leaf，并修复修剪后的失效激活 pane 指针；整个工作台为空时保留唯一空 pane
- 🖥️ **Windows 下隐藏 Git 子进程窗口**（[#301](https://github.com/omdsh-dev/DSH-better-sidebar/pull/301)，关闭 [#124](https://github.com/omdsh-dev/DSH-better-sidebar/issues/124)）：`runGit()` 统一加 `windowsHide: true`，仓库状态轮询与操作不再闪现控制台窗口（其他平台行为不变）
- 📁 **未跟踪文件夹内文件差异**（[#242](https://github.com/omdsh-dev/DSH-better-sidebar/pull/242)）：`git status` 从 `--untracked-files=normal` 切换为 `--untracked-files=all`——新文件夹内每个文件独立成行、可正常加载差异（修正 `fs.read` 报 "is a directory"，与 VSCode 默认行为一致）
- ⚡ **开关/拖拽每帧 React 重渲染消除**（关闭 [#315](https://github.com/omdsh-dev/DSH-better-sidebar/issues/315)）：centerRect 改 ref + 底栏 DOM 直写（零 React 渲染）；TabContent memo（显式比较器）；新增 frame-batcher 对 Divider/dock 拖拽按帧合并；拖拽期跳过无意义 locate。4x CPU 节流 A/B：开关 >17ms 帧 collapse 19→6 / expand 24→4~6，p95 21ms→15ms；拖拽不变（非回归）

### v0.15.1

自 v0.15.0 以来的全部更改：

**✨ 新功能**

- 💬 **侧边对话 Codex 风格转录重构**（[#314](https://github.com/omdsh-dev/DSH-better-sidebar/pull/314)）：转录改为**折叠行**——工具调用 / 思考 / 上下文注入统一为安静的单行 chrome（chevron + 标签 + 单行参数摘要，展开为 hairline 缩进正文，无卡片无填充），流式标签与创建 shimmer（shimmer = 生成中）、失败工具 danger、`prefers-reduced-motion` 停帧；**首条问题不再被边界提示吞掉**——上下文注入与首问拆分交付（边界 + 快照经 `agent.inject` 排队、问题唤醒驱动），转录把注入映射为可折叠注入行、真实用户消息（**含首问**）渲染为用户气泡，旧线程的首问同样拆分为独立气泡
- 📖 **README 重写**：功能导览（逐特性实机截图）、用户视角 DSH 兼容徽章、简化安装流程（`add` → `approve-builds` → `add`、node-pty 安全构建、粘贴到 DSH 安装提示）、插件生态 28+ 与分类折叠展示

**🐛 修复**

- 🖥️ **终端跨会话切换保活**（[#323](https://github.com/omdsh-dev/DSH-better-sidebar/pull/323)）：切到其他会话不再被当作瞬时掉线——客户端卸载时发送 `park` 控制帧，主机跳过 30s 重连宽限倒计时；切回会话（`open()` 取消 parked）或显式关闭恢复正常生命周期；agent 终端保持无限期存活
- 📂 **文件树上传遮罩不再拦截 Tab 拖拽**（[#317](https://github.com/omdsh-dev/DSH-better-sidebar/pull/317)）：拖拽 Tab（重排 / 跨 pane split）经过资源管理器时不再弹上传遮罩、不吞事件——统一按 `dataTransfer.types` 含 `Files` 门控（与面板宿主 shield 一致），Tab 正常落下；OS 文件拖拽行为不变
- 💬 **子代理自动展开去抖**（[#314](https://github.com/omdsh-dev/DSH-better-sidebar/pull/314)）：Side Chat 线程创建不再误弹任务页——0→N 触发 500ms 重臂并对实时快照按原基线重评估，标题过滤器识别线程后才放行；真实子代理依然自动激活任务页（宽屏展开侧边栏，窄屏只准备 Tab、不强制展开抽屉）

### v0.15.0

自 v0.14.0 以来的全部更改：

**✨ 新功能**

- 💬 **侧边对话(beta) Tab**（[#286](https://github.com/omdsh-dev/DSH-better-sidebar/pull/286)）：Codex 风格的侧边线程，**每个对话一个独立 Tab**——子会话继承主会话完整上下文（已完成回合 + 未回答消息 + 进行中回合的 assistant 输出与工具调用，以「interrupted」冻结标记诚实继承）；同组合创建（同 preset / provider / model）复用前缀输入缓存；线程对主会话列表不可见、零子代理目录噪音；线程内可持续追问（重启后自动冷恢复）；一键「保存为新会话」提升为顶层会话（[设计文档](docs/plans/2026-08-20-sidechat-tab-design.md)）
- 📤 **文件窗口上传**（[#239](https://github.com/omdsh-dev/DSH-better-sidebar/pull/239)）：头部「上传文件 / 上传文件夹」按钮 + 拖放上传（拖到树区 = 工作区根，目录行 = 进该目录，文件行 = 进其所在目录，对齐 VSCode）；上传时全屏模糊进度弹层（文件级进度 + 取消 / Esc）；上传中按钮禁用、成功后文件树自动刷新
- 🧩 **桌面兼容四选项**（[#284](https://github.com/omdsh-dev/DSH-better-sidebar/pull/284)）：位置兼容模式改为**主行下拉**——**自动检测**（默认，保守：仅使用标准的 Window Controls Overlay 几何，32/36px 等各壳差异自动跟随、最大化/还原实时更新，网页环境零修改）/ **DSH官方Web**（显式零适配）/ **壳兼容方案**（内置预设，手动启用；只收录 issue/PR 中出现过且 100+ star 的壳，命中环境带「已检测」提示）/ **自定义方案**（自定义 CSS + 下移距离）。旧版本已有兼容配置的用户自动落到自定义方案；交互控件统一退出桌面拖拽区（`no-drag`）；底栏推挤锚点复合选择器双保险（`[data-pane]` 与 `:has(> [data-slot])`）
- 🎛️ **设置页 UI/UX 现代化**（[#300](https://github.com/omdsh-dev/DSH-better-sidebar/pull/300)）：侧边卡片二级设置入口改为卡片底部「功能设置」设置条（替代右下角隐形齿轮，可发现性提升）；协调双色启用态（brand 激活强调 + success 绿勾选徽标）；全部颜色仍为 `--dsw-alias-*` 令牌派生，皮肤体系自动跟随
- ➕ **推荐插件目录新增**：`dsh-docs-panel` 全局文档面板（[#230](https://github.com/omdsh-dev/DSH-better-sidebar/pull/230)）、`dsh-flowglass`（[#261](https://github.com/omdsh-dev/DSH-better-sidebar/pull/261)）、`dsh-git-forge` 与 `dsh-ssh-tunnel`（[#204](https://github.com/omdsh-dev/DSH-better-sidebar/pull/204)）、`dsh-turn-review`（[#102](https://github.com/omdsh-dev/DSH-better-sidebar/pull/102)）

**🐛 修复**

- ⚡ **子代理页实时预览批量接口**（[#298](https://github.com/omdsh-dev/DSH-better-sidebar/pull/298)）：旧实现每个 running 子代理独立轮询 `subagents.history`，host 侧每次触发全量子代理枚举形成 O(N²) 放大、多子代理并发时页面卡顿——改为单个批量接口 `subagents.live`（一次枚举整棵子代理树）+ 客户端单轮询、单在途请求；展示逻辑与文案不变
- 🖱️ **拖拽中断 / 快速释放不再回滚**（[#249](https://github.com/omdsh-dev/DSH-better-sidebar/pull/249)，关闭 [#247](https://github.com/omdsh-dev/DSH-better-sidebar/issues/247) [#248](https://github.com/omdsh-dev/DSH-better-sidebar/issues/248)）：中断 / 快速释放提交最后已知位置；HMR 后中心列重定位兜底（修复热更新后底栏空白）
- 📐 **推挤变量挂载期持续有效**（[#259](https://github.com/omdsh-dev/DSH-better-sidebar/pull/259)，修复 [#258](https://github.com/omdsh-dev/DSH-better-sidebar/issues/258)）：拖拽松手后底边栏不再闪全宽
- 🔧 **适配 DSH 0.1.1-rc.1 / rc.2（@next）**（[#297](https://github.com/omdsh-dev/DSH-better-sidebar/pull/297) [#305](https://github.com/omdsh-dev/DSH-better-sidebar/pull/305)）：无代码逻辑改动
- 🔒 **上传链路安全加固**（[#239](https://github.com/omdsh-dev/DSH-better-sidebar/pull/239)）：`relativePath` 空段 / 绝对路径显式拒绝；临时文件唯一命名（并发上传互不干扰、崩溃不阻塞）；写流错误监听（磁盘失败不崩溃进程）；客户端错误码与服务端统一、413 本地化
- 🔐 **文件 API workspace 边界加固**（[#328](https://github.com/omdsh-dev/DSH-better-sidebar/issues/328)）：`fs.tree/read/write`、媒体、HTML 预览和上传统一按真实路径限制在会话 workspace 内，拒绝越界绝对路径与外链符号链接

### v0.14.0

> ⚠️ 本版起需要 DSH ≥ 0.1.0-rc.8。自 v0.13.1 以来的全部更改：

**✨ 新功能**

- 🖼️ **统一面板宿主注入重构**（[#232](https://github.com/omdsh-dev/DSH-better-sidebar/pull/232)）：面板/开关簇迁入 `[data-dsh-panel-host]` 固定含块层（`fixed inset-0 z-40`），免疫桌面套壳中间层 transform 对 fixed 含块的劫持；挂载自检（页面级 transform → `data-dsh-panel-host-degraded` 降级同步，按未修正几何判定、祖先变换消失才退出）；推挤锚点改 `#root [data-dsh-frame] > [data-pane="conversation"]` + `#root` calc 宽度防桌面壳加性溢出；chunk 激活重验证（HEAD+ETag 保留未变 chunk，5s 超时兜底 fail-open）；`visualViewport` 键盘 inset + `env(safe-area-inset-*)` 移动端适配
- 📂 **文件打开方式默认独立**（[#232](https://github.com/omdsh-dev/DSH-better-sidebar/pull/232)）：`editorExplorer` 默认从「合并」改为「独立」——新会话树点击 / 打开文件按路径**新开**文件 tab，无路径窗口即纯资源管理器；合并模式保留为可选手动开启
- 🖥️ **终端 shell / shellArgs 设置页可配**（[#232](https://github.com/omdsh-dev/DSH-better-sidebar/pull/232)）：终端卡齿轮二级页面新增「Shell 路径」「Shell 参数」两行配置（此前只能通过 `cordis.patch.yml` 配置）——设置页写入后对**之后打开的** UI 终端与模型终端（`terminal_create`）即时生效；留空保持 yaml → `$SHELL` / 登录 shell / `powershell.exe` 的既有解析顺序
- 🏷️ **设置页版本徽标**（[#232](https://github.com/omdsh-dev/DSH-better-sidebar/pull/232)）：侧边卡片设置页顶部新增 `DSH-better-sidebar v0.14.0` 身份徽标（版本与服务实例同步，由测试守护）
- 🔍 **添加插件目录搜索 / 分组 / 独立滚动**（[#232](https://github.com/omdsh-dev/DSH-better-sidebar/pull/232)）：为插件生态增长做准备——目录列表顶部加实时搜索（按名称 / id / 描述过滤），条目支持可选 `category` 分组渲染，列表独立滚动（弹窗不再随条目数无限增长）

**🐛 修复**

- 🧩 **rc.8 模块系统迁移**（[#232](https://github.com/omdsh-dev/DSH-better-sidebar/pull/232)）：rc.8 不再暴露 `window.__DSH_MODULES__` 页面全局（改由 `ctx.modules` 服务提供），懒加载 chunk 的外部依赖解析全面失效——client 注入 `modules` 服务 + 插件自有全局共享给 chunk 副本（终端 / 编辑器 / Mermaid 恢复正常按需加载）
- 🧩 **chunk 重验证屏障健壮性**（[#232](https://github.com/omdsh-dev/DSH-better-sidebar/pull/232)）：HEAD 重验证加 5s 超时兜底（路由挂起时 fail-open 重取，屏障不再可能无限期阻塞懒加载）；`resetChunks` 清挂起的重验证屏障
- 🖱️ **拖拽健壮性**（[#232](https://github.com/omdsh-dev/DSH-better-sidebar/pull/232)）：快速释放（浏览器合并 / 丢失 pointermove 突发）时提交最后已知拖动位置而非回退；`pointercancel` / 捕获丢失中断同样保留拖动结果；提交后立即重测中心列（消除底栏宽度中间帧抖动）；HMR 重激活后中心列重定位兜底（`<html>` 样式观察 + 底栏打开重测），修复热更新后底栏空白 / 输入框位移

### v0.13.1

**✨ 新功能**

- 📊 **Markdown 预览安全渲染 Mermaid 图表**（[#164](https://github.com/omdsh-dev/DSH-better-sidebar/pull/164)）：预览的 md 含 mermaid fence 时按需下发 `client-mermaid.js` chunk（~7MB，无 mermaid 文件零加载）；纵深防御渲染——`securityLevel: 'strict'` + `htmlLabels: false`（节点文字走真实 SVG `<text>`）+ SVG 注入前二次清洗（删 `foreignObject`/`script`/外来 HTML 元素、剥 `@*`/`on*`/`href` 属性）；点击图表在弹窗中放大（滚轮以鼠标为中心缩放、拖拽平移、工具栏与快捷键），深浅色跟随重渲、解析失败回退原码
- 🖥️ **终端 shell 与 shellArgs 可配置**（[#125](https://github.com/omdsh-dev/DSH-better-sidebar/pull/125)）：`cordis.patch.yml` 的 `better-sidebar.config` 可指定 `shell` / `shellArgs`（`shellArgs` 非空时完全替换默认参数；未配置维持自动解析 `$SHELL` / 登录 shell / `powershell.exe` 原行为），UI 终端与 agent 终端（`terminal_create`）同时生效；终端 tab 标题改用 shell 名（bash / zsh / powershell），内部标识改 UUID，同 shell 可开多个终端

**🐛 修复**

- 🔗 **聚合双挂载自动退让**（[#200](https://github.com/omdsh-dev/DSH-better-sidebar/pull/200)）：聚合包（如 dsh-web-ui-all）以独立条目 id 挂载同包时，`cordis.patch.yml` 的守卫表达式自动禁用自身 `better-sidebar` 行，不再重复注册 `/sidebar/api` 导致 `duplicate prefix route` 整个插件树启动失败（`dsh web` 崩溃）；独立安装行为不变
- 🔧 **适配 DSH 0.1.0-rc.7**（[#207](https://github.com/omdsh-dev/DSH-better-sidebar/pull/207)，修复 [#206](https://github.com/omdsh-dev/DSH-better-sidebar/issues/206)）：修复 DSH 主框架升至 rc.7 后选模型 / 发消息报 `agent-presets: refusing to compose an unscoped context` 的问题

### v0.13.0

**✨ 新功能**

- 📁 **文件窗口与资源管理器二合一**（[#151](https://github.com/omdsh-dev/DSH-better-sidebar/pull/151)）：新 `editorExplorer` 设置（编辑器卡齿轮）——文件 tab 增加路径输入框头部 + 可开关的右侧停靠文件树（每 tab 记忆展开/宽度，左缘拖拽调宽 160~480px，全局文件名搜索走 host `fs.search` 路由，预算封顶并跳过 `.git` / 符号链接目录）；独立模式（默认）树点击 / 输入框 Enter **按路径新开**文件 tab，合并模式**原地切换**当前 tab；新会话默认 seed 空文件窗口（`Files`）替代 explorer tab，无路径窗口在独立模式为纯资源管理器、合并模式为带 chrome 的空文件窗口；树右键提供「在新 Tab 中打开」「在侧边打开」（split）
- 🎛️ **声明式设置 select 行**（[#151](https://github.com/omdsh-dev/DSH-better-sidebar/pull/151)）：设置项新增 `type: 'select'`（`options` 支持 value/title/desc/icon，`multi` 多选存数组）；带图标的选项渲染大图标选项卡、收起态同样显示图标；`editorExplorer` 改为图标化下拉（合并 / 独立）；能力清单新增 `settingSelect`
- 🔀 **与 dsh-web-ui 家族右侧面板互斥**（[#181](https://github.com/omdsh-dev/DSH-better-sidebar/pull/181)）：读取 `aionui-panel` 设置命名空间的提供方选择——当选择「使用 aionui-panel」时，整个 better-sidebar（右侧栏 / 底部面板 / 浮动入口 / 各类接管）不再挂载；选择 DSH-better-sidebar（或未安装 aionui）时正常。设置页保存后实时生效（settings-document 推送），无需刷新

### v0.12.3

**✨ 新功能**

- 🎨 **皮肤兼容（令牌驱动）**：全面消费 DSH 设计令牌，与 dsh-web-ui 皮肤中心 10 款皮肤兼容，换肤自动跟随；终端/编辑器表面在透明/半透明玻璃值下回退不透明底色，文字不叠在皮肤背景上（[#110](https://github.com/omdsh-dev/DSH-better-sidebar/pull/110)，修复 #106 #105 #90 #60，附带 #52 #57 #92）
- 🗂️ **统一路径处理**：UNC 路径 / 软链接分类（目录软链接可展开、失效链接标红）、HTML 路由平台守卫（[#134](https://github.com/omdsh-dev/DSH-better-sidebar/pull/134)，#65 #67 #43 #79 #115）
- 🖥️ **终端 shell 可配置**：设置项自定义 shell，Windows 自动探测 pwsh（[#95](https://github.com/omdsh-dev/DSH-better-sidebar/pull/95)）
- 📝 **编辑器新增语言**：C# / Kotlin / Swift 语法高亮（[#120](https://github.com/omdsh-dev/DSH-better-sidebar/pull/120)）
- 🧭 **设置页导航图标**：设置页导航图标与布局优化（[#114](https://github.com/omdsh-dev/DSH-better-sidebar/pull/114)）
- ➕ **推荐插件目录新增**：`dsh-git-remotes`——Git 远程 Tab（分支/上游/ahead-behind、fetch 可 prune、ff-only pull、确认后才 push，不替换内置暂存/提交）（[#91](https://github.com/omdsh-dev/DSH-better-sidebar/pull/91)）；`dsh-video-preview`——视频内联预览（.mp4/.webm/.mov/.mkv/.avi 等，自带 /video 宿主路由支持 HTTP Range 206 拖进度条，不受 20MB mediaLimit 限制）（[#126](https://github.com/omdsh-dev/DSH-better-sidebar/pull/126)）

**🐛 修复**

- 🔧 **xterm 依赖迁移**：弃用的 xterm 迁移至 `@xterm/xterm`（Closes [#122](https://github.com/omdsh-dev/DSH-better-sidebar/issues/122)，[#128](https://github.com/omdsh-dev/DSH-better-sidebar/pull/128)）
- 📝 **Markdown 编辑器**：选区转对话弹窗恢复可用（[#24](https://github.com/omdsh-dev/DSH-better-sidebar/pull/24)）
- 🖼️ **Markdown 预览支持本地/相对路径图片**：预览 `.md` 时把指向本地文件的图片目标（相对/绝对路径、引用式 `[id]: url`）重写为 `/sidebar/file` 媒体 URL 并显示（此前仅绝对 http(s) 图片能渲染，相对路径只显示 alt 文本）
- 🐛 **node-pty 加载失败不再拖垮 server**（[#140](https://github.com/omdsh-dev/DSH-better-sidebar/issues/140)）：宿主半改为懒加载 node-pty，缺失时插件照常挂载，终端以修复提示横幅（可复制命令 + 重试按钮）呈现，agent 终端工具自动跳过
- 🧪 测试工程：单元测试拆分（#141）+ smoke 偶发失败修复

</details>
