# 2026-12-09 Issue 分诊与标签标记

> 依据：[`.agents/skills/issue-triage/SKILL.md`](../../.agents/skills/issue-triage/SKILL.md)。
> 触发：管理员在 QQ 群要求先报 P0~P3 数量，确认后按现有 labels 开始标记；过期条目标 `expired` 并评论理由，**不关闭任何 issue**。

## 1. 快照

| 项 | 数值 |
| --- | --- |
| open issue | 173 |
| open PR | 94 |
| 本次前无标签 issue | 90 |
| 本次前已有 P 标签 | 83（P3 68 / P2 15） |
| 当前基线 | v0.34.0-alpha.4（DSH 0.2.3-alpha.4+） |
| 支持线表 | [dsh-version-adaptation.md](../dsh-version-adaptation.md) |

## 2. 标记结果

| 优先级 | 数量 |
| --- | --- |
| P0 | 0 |
| P1 | 6 |
| P2 | 40 |
| P3 | 127 |

- 173 条全部有且仅有一个 `P0`~`P3` 标签（已回读校验，`badP=0`）。
- 类型标签覆盖 173/173；领域标签覆盖 167/173。
- 90 条无标签 issue 按「类型 + 领域 + 优先级」补齐；已有标签一律保留，未改任何既有优先级。
- 领域刻意留空的 6 条：#1333、#872、#868、#581、#474、#185——跨领域或纯流程/文档类，按 skill「不硬塞」处理。

### 本次新增标签的 90 条

| Issue | 标题 | 类型 | 领域 | 优先级 |
| --- | --- | --- | --- | --- |
| #934 | fix(editor): 行号槽着色不随文档变更重新锚定——打字后与左侧色条不一致（#212 后续） | bug | area/editor | P3 |
| #935 | perf: git 轮询收敛后的后续项（numstat 无 pathspec / runGit 无字节上限 / fs compact 探测无总量上限 / 500ms 强制布局轮询等） | chore | area/git | P2 |
| #938 | Extension points for downstream deployments: job detail, sidechat gate, custom side threads, seed bound | enhancement | area/sidebar | P3 |
| #958 | [Feature Request] 子代理「任务管理」页支持归档已结束 / 已过期的子代理（可撤销，区别于删除） | enhancement | area/sidebar | P3 |
| #962 | 侧边对话 fork 压缩过的父会话时复制整份事件日志——种子规模与启动耗时随父会话而非活跃上下文增长 | bug | area/sidebar | P2 |
| #977 | feat(files): 支持文件名模糊匹配与全文搜索 | enhancement | area/explorer | P2 |
| #982 | [Bug] Windows: 文件树根目录对非活跃会话回退为 C:\（0.25.0+ 回归，0.24.1 正常） | bug | area/explorer | P2 |
| #990 | [建议] 泳道分支切换器默认选中当前分支，并使用官方组件与样式 | enhancement | area/git | P3 |
| #994 | The Desktop app failed to start after install `dsh-better-sidebar` and seems no way to rollback | bug | area/build | P3 |
| #997 | [Feature] 右侧栏同一窗口内的两格支持上下排列（现在只有左右，且没有入口） | enhancement | area/sidebar | P3 |
| #1003 | [Feature] 文件树根目录可选：切回主检出或任选 linked worktree（当前只能靠重启宿主） | enhancement | area/explorer | P3 |
| #1023 | 功能请求：增加快捷打开侧边对话 | enhancement | area/sidebar | P3 |
| #1025 | File tree fails to show a directory created by another session's background task | bug | area/explorer | P2 |
| #1031 | 使用dsh-remote加载远程，better-sidebar的git没法显示远程的git内容 | bug | area/git | P3 |
| #1036 | [Suggestion] 兜底页应给出对应预览插件的安装引导（音频/视频/Office），而不只是「下载查看」 | enhancement | area/editor | P3 |
| #1062 | [Feature] 多模态文件预览查看需求 | enhancement | area/editor | P3 |
| #1063 | perf: 会话 cwd 冷读路径的后续项（首扫限流 / worktree 根配置 / 慢 git 可观测性 / Git Graph 去重） | enhancement | area/sidebar | P2 |
| #1071 | [Bug] macOS Desktop: Cmd+Q sometimes does not quit with unsaved editor changes | bug | area/editor | P2 |
| #1082 | dsh-zen-remote 远程会话支持：协作声明协议 v2 已就绪，配套 PR 已提交（#1081） | enhancement | area/sidebar | P3 |
| #1086 | [Bug] 右侧栏面板列表在内容溢出时无法滚动 | bug | area/sidebar | P2 |
| #1090 | 功能建议-侧边栏是否可以增加默认设置，比如底部弹出可默认打开终端，右边弹出默认打开浏览器等等，这样可以更符合自己的使用习惯 | enhancement | area/sidebar | P3 |
| #1113 | [建议] 侧边对话运行时，左侧原生会话列表没有任何运行指示（父会话行保持 idle）/ Side Chat threads show no running indicator in the native session list | enhancement | area/sidebar | P3 |
| #1125 | request: add font probe support for terminal and theme support for files preview | enhancement | area/editor | P3 |
| #1126 | 侧边栏打开md文档，暂不支持uml图 | enhancement | area/editor | P3 |
| #1127 | [Feature] Indent guides in tree and editor, plus folder chevrons | enhancement | area/explorer | P3 |
| #1128 | [Feature] 提供供集成包通过配置定制展示内容的接口 | enhancement | area/sidebar | P3 |
| #1136 | [Bug] Desktop（app.asar）构建：host 半边无法解析 @deepseek-ai/*，补进 profile 又会遮蔽宿主核心行导致启动失败 | bug | area/build | P2 |
| #1153 | [Feature] Markdown 预览/编辑 字号独立可调（± 控件）\| Per-mode markdown font size with ± control | enhancement | area/editor | P3 |
| #1155 | [Feature] 编辑器头部需要外部插件动作注册位（文件 tab 被插件接管后宿主按钮消失） | enhancement | area/editor | P3 |
| #1158 | Side Chat child log permanently unreadable - SessionFormatError: llm/retry provider does not match the open request/header | bug | area/sidebar | P2 |
| #1160 | 建议：增加「不接管文件页 (files tab)」开关，以兼容 multi-root 工作区插件 | enhancement | area/sidebar | P3 |
| #1163 | 镜像的远程工作区：文件页只显示一个镜像 id、无法浏览（explorer 走的是本机 fs） | bug | area/explorer | P3 |
| #1167 | Markdown preview: a `[label]:` line inside a fenced code block is duplicated at the end of the document | bug | area/editor | P2 |
| #1171 | lib/ bundles js-yaml 4.3.0, KaTeX 0.16.47 and DOMPurify 3.4.12/3.4.14 (mermaid 11.17.0 frame and client-editor.js), not visible to npm audit | chore | area/build | P3 |
| #1174 | [Bug] sidebar_open 的 delivered 无法区分「排队中」与「通道已死」，且文案与实测不符（0.30.1 + 宿主 0.2.2-rc.1） | bug | area/sidebar | P2 |
| #1178 | [Feature] 任务管理面板显示子代理实际使用的模型与服务商（已有 draft PR #1118），并希望本地定制不被升级覆盖 | enhancement | area/sidebar | P3 |
| #1179 | [nit] 每次页面加载都打 console.info("quote chips ready")，建议降到 debug | chore | area/sidebar | P3 |
| #1183 | ai 生成 git commit message 的时候 可以指定语言和格式 | enhancement | area/git | P3 |
| #1185 | [Suggestion] 上传大文件时进度条停在 0%，只有传完才跳到 100%（文件级进度，无字节进度 / file-level progress only） | enhancement | area/explorer | P3 |
| #1193 | [dsh-plugin.org \| dsh-plugin-hub] build scripts blocked by pnpm allowlist: omdsh-dev/dsh-better-sidebar | bug | area/build | P3 |
| #1194 | [dsh-plugin.org \| dsh-plugin-hub] build scripts blocked by pnpm allowlist: omdsh-dev/dsh-better-sidebar | bug | area/build | P3 |
| #1197 | Expose a selection hook in the viewer service | enhancement | area/editor | P3 |
| #1199 | `changes_summary` adds ~1.4s to every prompt submission on Windows | bug | area/sidebar | P2 |
| #1201 | [Bug] 右侧栏文件树 PC 端右键不弹菜单（手机端长按可弹）—— 注入的 <Menu> 缺少 contextual/isExternalTrigger | bug | area/explorer | P2 |
| #1211 | feat(file-tree): 右键「复制文件」写入系统剪贴板（CF_HDROP），可直接粘贴到微信/邮件 | enhancement | area/explorer | P3 |
| #1215 | [dsh-plugin.org \| dsh-plugin-hub] plugin install failed: omdsh-dev/dsh-better-sidebar | bug | area/build | P3 |
| #1217 | [Security] Desktop HTML preview can read and exfiltrate arbitrary local files | bug | area/security | P1 |
| #1218 | [Bug] 打开右侧栏默认无内容显示，必须点「分栏 / Split」才显示（0.32.1 / DSH 0.2.2-rc.3 Desktop） | bug | area/sidebar | P3 |
| #1231 | [feature-request] 右侧预览文件时，支持在文内搜索关键字 | enhancement | area/editor | P3 |
| #1242 | git checkout --end-of-options <branch> fails on older git (branch switching broken) | bug | area/git | P3 |
| #1243 | 侧边任务栏的各个卡片窗口的字体调整不方便且仓库没有类似的调整样式配置 | enhancement | area/sidebar | P3 |
| #1244 | 建议推荐 DrawEdit：在 Better Sidebar 里直接编辑 draw.io 图 | enhancement | area/editor | P3 |
| #1246 | feat(editor): 编辑器标签工具栏加「复制绝对路径」按钮 | enhancement | area/editor | P3 |
| #1247 | [Feature] host 侧文件树 fs provider 注册点：让镜像/远程工作区插件接管 explorer 的取数 | enhancement | area/explorer | P3 |
| #1250 | DSH桌面端IDE 模式：点「+」完全无反应。 | bug | area/sidebar | P3 |
| #1253 | 问题反馈与功能请求：Fork 对话后保留状态[功能]，添加引用后聚焦输入框[功能]，以及公式引用乱码[Bug] | bug | area/editor | P3 |
| #1255 | [Feature] Git 透镜只读模式 + 外部写入后失效（与另一套 Git UI 共存） | enhancement | area/git | P3 |
| #1262 | Goals tab crashes: Cannot read properties of undefined (reading 'map') when workflow run feed lacks phases | bug | area/sidebar | P1 |
| #1263 | [dsh-plugin.org \| dsh-plugin-hub] plugin does not support the DSH version in use: omdsh-dev/dsh-better-sidebar | bug | area/build | P3 |
| #1265 | Side chat: a thread archived by closing its tab can be re-bound, and every later prompt ends as a silent `turn/end{blocked}` | bug | area/sidebar | P2 |
| #1266 | [Bug] 文件搜索结果行没有右键菜单（树行有）/ Search result rows have no context menu | bug | area/explorer | P3 |
| #1268 | 起始页卡片：没带 icon 的条目直接留空，建议按宿主规范画占位 | enhancement | area/sidebar | P3 |
| #1273 | [dsh-plugin.org \| dsh-plugin-hub] plugin does not support the DSH version in use: omdsh-dev/dsh-better-sidebar | bug | area/build | P3 |
| #1277 | entriesOf 未归一化 description：第三方插件传入非函数值会让「开始」页整体 crash | bug | area/sidebar | P1 |
| #1281 | [Bug] Side chat: an approval request hangs the thread forever — no card, no allow/reject (0.33.0 / DSH 0.2.2-rc.5) | bug | area/sidebar | P2 |
| #1284 | 侧边对话 submitKey 增加第三种模式（Enter 换行 · Shift/Ctrl+Enter 发送） | enhancement | area/sidebar | P3 |
| #1287 | [Bug] 侧边对话把整份父会话日志当种子：长会话必被 413 request_too_large 拒绝，界面却只显示可重试的 90s 超时（0.33.0 / DSH 0.2.2-rc.5） | bug | area/sidebar | P1 |
| #1290 | Tab strip / sidebar chip identify an opened file by basename only — tooltip never shows the full path | enhancement | area/tabs | P3 |
| #1295 | [dsh-plugin.org \| dsh-plugin-hub] plugin does not support the DSH version in use: omdsh-dev/dsh-better-sidebar | bug | area/build | P3 |
| #1297 | perf: two 500ms polling loops force full-page layout recalc on every tick — mobile devices heat up | bug | area/sidebar | P2 |
| #1303 | [Bug] UTF-16LE 大文件首次分页预览出现乱码和换行异常 | bug | area/editor | P2 |
| #1304 | [Bug] Windows: 聊天链接 /E:/... 在侧栏被折叠为 \E:\...（resolveAddressPath 前导斜杠） | bug | area/editor | P2 |
| #1309 | [Feature] 兼容 Linux/POSIX 风格绝对路径：/d/Git/... 在 Windows 工作区被折叠为 \d\Git\... 并锚定到 C 盘 | bug | area/editor | P2 |
| #1310 | 侧边对话界面, 输入框下面按钮的tooltip一直不消失, 挡在输入框上 | bug | area/sidebar | P3 |
| #1311 | [Bug] Long-running Desktop renderer crash / memory growth with keepMounted native tabs (0.33.0) | bug | area/sidebar | P1 |
| #1314 | [dsh-plugin.org \| dsh-plugin-hub] plugin does not support the DSH version in use: omdsh-dev/dsh-better-sidebar | bug | area/build | P3 |
| #1315 | 功能请求：Git 面板在「当前目录不是仓库」时提供「初始化 Git 仓库」按钮 | enhancement | area/git | P3 |
| #1316 | 功能请求：文件树固定停靠在左侧（合并模式「左树右预览」），并跨会话保持 | enhancement | area/explorer | P3 |
| #1317 | [Bug] 浏览器模式（Web GUI）沙箱 HTML 预览：外链 CSS/JS/图片全部 403，页面无样式、脚本不执行（0.33.0 / main 同样） | bug | area/editor | P2 |
| #1319 | [Bug] 关闭侧边对话后重开会接回已归档的旧对话：reattach 在 threads 为空时仍返回 remembered | bug | area/sidebar | P2 |
| #1323 | [Bug] 另一窗口的右侧栏全屏时，本窗口底部工作台展开后留白 | bug | area/sidebar | P3 |
| #1325 | [DS Bot 桌面版] 插件界面在 DS Bot 里不显示：需要声明 dsBot.ui | bug | area/sidebar | P3 |
| #1326 | [UX] Git 变更列表：文件夹行只显示末级名字，文件行却重复目录前缀 | enhancement | area/git | P3 |
| #1328 | [Bug] DSH 0.2.3-alpha.4: plugin fails to import — dsh-session/surface subpath removed (root cause + verified 2-line fix) | bug | area/build | P1 |
| #1333 | Featured as an Official Pick in Awesome DeepSeek Harness 🐋 | documentation | — | P3 |
| #1335 | [Feature] 代码预览支持符号表索引和快速跳转 | enhancement | area/editor | P3 |
| #1336 | Feature request: expose preview-iframe selections to client plugins (annotation bridge / injection hook) | enhancement | area/editor | P3 |
| #1340 | perf: dock-fallback 的 resize 监听在入口未渲染时仍跑命中测试走查（长会话每次 resize 上万次 rect 读取） | bug | area/sidebar | P2 |
| #1343 | [Bug] Official Desktop 0.2.2-rc.5: Open in Application / Show in File Manager fails for local workspace files | bug | area/explorer | P2 |
| #1344 | [Bug] hardssh SSH workspace incompatibility: native Files tab works, but enabling Better Sidebar breaks remote file browsing/opening | bug | area/explorer | P2 |

## 3. expired（5 条，均未关闭）

| Issue | 标题 | 过期理由 | 证据 |
| --- | --- | --- | --- |
| #640 | 底部面板错误置顶 | DSH 0.1.5-rc.1 + 插件 v0.19.1 均已出支持线；根因在宿主设置弹窗未 portal，宿主 0.1.7-rc.2 起已修，受支持组合上不复现 | [评论](https://github.com/omdsh-dev/DSH-better-sidebar/issues/640#issuecomment-7544816871) |
| #681 | Follow Model | 环境停在 DSH v0.1.5-rc.2 / 插件 v0.1.5-rc.2；10-04 已追问界面并声明 14 天无回复按无法复现处理，至今无新信息；侧边对话 v0.24.x 起已继承当前模型（#691） | [评论](https://github.com/omdsh-dev/DSH-better-sidebar/issues/681#issuecomment-7544818909) |
| #1215 | [dsh-plugin.org \| dsh-plugin-hub] plugin install failed: omdsh-dev/dsh-better-sidebar | dsh-plugin-hub 自动生成的安装失败报告，无可用日志；环境 DSH v0.2.2-rc.1 对应插件 v0.32.0，当前版本线已到 v0.33.0 / v0.34.0-alpha.4+ | [评论](https://github.com/omdsh-dev/DSH-better-sidebar/issues/1215#issuecomment-7544821018) |
| #1263 | [dsh-plugin.org \| dsh-plugin-hub] plugin does not support the DSH version in use: omdsh-dev/dsh-better-sidebar | 版本错配：插件 v0.32.1 要求 DSH 0.2.2-rc.2+，本机 0.2.1-rc.3；0.2.1-rc.x 应装 v0.28.2，拒绝属于预期行为 | [评论](https://github.com/omdsh-dev/DSH-better-sidebar/issues/1263#issuecomment-7544823164) |
| #1273 | [dsh-plugin.org \| dsh-plugin-hub] plugin does not support the DSH version in use: omdsh-dev/dsh-better-sidebar | 版本错配：插件 v0.33.0 声明 engines.dsh >=0.2.2-rc.3，本机 0.2.2-rc.2；应装 v0.32.1，拒绝属于预期行为 | [评论](https://github.com/omdsh-dev/DSH-better-sidebar/issues/1273#issuecomment-7544825067) |

5 条评论首行均为自动化代理声明，正文使用 issue 语言，并给出支持线/后续动作。

## 4. 遗留与未执行

- 未关闭任何 issue、未修改 issue 正文。
- 看板（Projects v2）同步未执行：当前 token 缺 `project` scope，需维护者 `gh auth refresh -s project` 后再跑 `.agents/skills/issue-triage/scripts/board-sync.mjs`。
- 已有 P 标签的 83 条只在过期判定时复核，未做优先级重排；如需按新基线复审，另开批次。
