# 宿主契约与现行约束

> 当前基线：**DSH 0.4.0-rc.1**（`engines.dsh: >=0.4.0-rc.1 <0.5.0`，Node `^24.22.3 || >=26.13.1`，见 [dsh-version-adaptation.md](dsh-version-adaptation.md)）。
> **B 节编号保持不变**：代码、测试与文档里写的「AGENTS.md §3.4 第 N 条」或「§3.10」仍对应本文 B 节第 N 条（已退役条目保留编号并注明退役）。

## A. 现行平台约束

- **HTTP/WS 准入**：均由宿主 Connection 的 `admit(req)` 裁决 Host/Origin 与浏览器认证，读返回对象上的 `rejection` 字段。`admit` 委托给嵌套服务 `connection:authentication`（DSH 0.4 起关联服务键名用 `:`，旧 `.` 形态仅作过渡规范化），须在 `ctx.inject(['connection:authentication'])` 子 fiber 内执行；服务缺席即抛错，不自建信任表。
- **Node 基线**：与 `@deepseek-ai/dsh@0.4.0-rc.1` 对齐，插件 `engines.node` 为 `^24.22.3 || >=26.13.1`；CI / release 的 setup-node 钉 `24.22.3`。
- **只读文件预览的让出边界**：插件把 `xlsx xls csv tsv fods pdf png jpg jpeg gif webp svg bmp ico doc docx ppt pptx` 让给宿主 `ui-sidebar-documentpreview`（`src/client/native/index.ts` 的 `editor.canOpen` 认领前拒绝，返回 `false` 交回内置 `text` 的 `fallback` 档）；自己保留 `md/markdown/mdx`、`html/htm`（沙箱预览 + 开关）与 `code` catch-all（可编辑 CodeMirror + 保存）。**拒绝清单不得宽于宿主渲染器**，由 `tests/native/native-surface.spec.ts` 双向钉住。未知二进制（`.zip`/`.wasm`）仍由 `code` 认领并在 `editor-host.tsx` 走 `load.status === 'binary'` 下载面板。
- **宿主 `browser` kind 在 web profile 不挂载**，e2e 显式断言它缺席。
- **外链接管只认领声明了 `urlTarget` 的链接**，其余放行给宿主；目标类型不可用时回退 `window.open(url, '_blank', 'noopener,noreferrer')`。
- **`files` kind 由插件接管**：宿主自带 watch 覆盖不到它，插件自持 `src/host/fs/fs-watch.ts`（每连接一组 `fs.watch`，150ms 去抖，上限 64 句柄）+ `src/client/explorer/use-dir-watch.ts`（`/sidebar/ws/fs-watch` 按展开目录订阅，折叠即退订）。
- **测试 harness 与 e2e 要点**：`tests/browser-globals.ts` 的 `window` shim 须提供 `addEventListener` / `removeEventListener` / `dispatchEvent` / `matchMedia`（`ui-primitives` 在模块求值期调用）；e2e 的 token 交换走 Playwright `request.newContext({ maxRedirects: 0 })`（避免跟随 303 丢掉 `Set-Cookie`）。
- **会话身份**：幽灵字段 `.current` 不存在，一律读 `ctx.sidebarRight.mounted`（`ObservableSnapshot<SessionId | undefined>`）。`Pending` 队列与 `openTabIn/openResourceIn/closeIn` 保留，用于写未上屏会话 store。
- **插件设置面（改设置前先读 `src/host/config.ts` 头注释）**：命名空间即 Loader 行的 `entry.options.id`（用 `ownEntryId(ctx)` 运行时自发现，**禁止硬编码**）。volatile 偏好**必须用 `@deepseek-ai/schemastery`** 并收集 `.volatile()` 返回值；读取用 `describe({ redactSecrets: true })`，写入用 `update(ns, patch, expectedRevision)`（保留 409 冲突分支）；普通字段改值会触发重挂，volatile 走 live-commit；须调用 `settings.configure({ auto: false }, ctx.fiber)` 避免重复渲染；不要监听 `settings/document-updated`（兄弟 fiber 收不到）。
- **会话格式 v4**：`source.kind` 一律用 `plugin:dsh-better-sidebar`（`plugin` 会被硬拒）；tool 结果消息解析仅读取 0.1.7+ 顶层 `content` 与 `isError`。
- **客户端会话快照与后台任务**：子代理目录读 `SessionListState.projectionsBySession[sid]?.values.subagentCatalog`；后台任务页直接读宿主客户端 `ctx.jobs` 服务（`src/client/tasks/jobs-client.ts`），**不自建 `jobs.*` 路由**。
- **菜单定位与 macOS drag 区域**：`Menu` 使用 `anchorRef` / `anchorPoint` 与 CSS Anchor Positioning，子菜单 portal 到 `document.body`（测试区分用 `data-submenu-layout="side|page"`），插件不覆写子菜单几何；body portal 根天然 `no-drag`，mermaid 全屏 scrim 保持 `initial !important`。
- **会话当前执行目录**：已 attach 会话读 `ctx.workingDirectory.get(session)`（配合 epoch 失效缓存）；cold/detached 会话走 `ctx.sessionPersistence.stat(id)`（只读首帧 header + 进程内 memo/单飞），**绝不为取 cwd 调 `observeSession(..., { projectionMode: 'all' })`**（会解码整份日志导致 OOM）。linked worktree 按 base 目录记账。
- **终端 label**：`TerminalBlockLabels` 必填 `commandLine(line)`，所有词典同步。

## B. 宿主契约（原 AGENTS.md §3.4 第 1–13 条）

1. **一次性 token 鉴权**：就绪行 `dsh web: http://127.0.0.1:<port>/?token=<43字符>`（导航换签名 cookie，干净 URL 401）。`e2e-mount.sh` 的 URL grep 必须延伸到空白（`[^ ]*`）；e2e 统一走 `tests/e2e/host.ts`（`parseLaunchUrl` 与 `gotoPage()`，先换 cookie 再带 query 导航）。插件 `/sidebar/*` 路由同源 fetch 不受影响。
2. **Remote gateway 斜杠 RPC（唯一方言）**：`POST /api/workspace/create`，payload 为 `{args: {...}}`，args 按控制器 TS 参数名包装（`workspace/create`、`session/create` → `{args:{request:{...}}}`；`session/list` 必须带 `_request`）。由 `tests/e2e/host-protocol.ts` 的 `rpcAttempt` 封装。
3. **`MarkdownText` labels 嵌套契约**：必填 `labels: { code: { copyLabel, copiedLabel, toolbarLabels: { codeLabel, wrapLabel, unwrapLabel } }, footnotes }`（漏传回退硬编码中文）。所有渲染点统一走 `src/client/editor/markdown-labels.tsx` 的 `markdownTextProps()`。新 code card 对无高亮语言（含 mermaid）不把 info string 放进 DOM，`src/client/editor/mermaid-markdown.tsx` 按围栏正文匹配。
4. **侧边对话（sidechat）**：*自建转录路线（`sidechat-core` / `sidechat.events`）已于 0.2.3-alpha.4（v0.34.0-alpha.4）退役*。现行实现完全走官方远程侧边对话插件 `remote.sidechat.fork`（按服务全名 `ctx.get('remote:sidechat')` 读取，DSH 0.4 起的关联服务键名）与公开 slots，打开 `dsh-resource://sidechat/session/<child>`；安装 / 启用走插件管理服务 `ctx.get('remote:pluginManager')`；兼容性必须同时确认 `sidechat` tab 类型与 `remote.sidechat.fork`（旧版 0.2.x 只有 tab 类型），缺少 Remote 或已装版本与宿主 release version 不符时展示重装引导（`removeBundle` → 按宿主精确版本 `installBundle(expected)`），未安装官方插件时展示安装页。
5. **`dsh-subagent` 的 `SUBAGENT_DESCRIPTOR_VERSION` 仍是 3**：测试断言跟随常量，不硬编码字面量。
6. **`@deepseek-ai/dsh-client-runtime` 已消亡**：继任 seed 为 `dsh-client-store`，仓库中不得残留活引用。
7. **e2e scratch profile 的 `minimumReleaseAgeExclude` 含 `'@deepseek-ai/*'`**（`scripts/e2e-common.sh` 的 `e2e_write_profile` 与仓库根 `pnpm-workspace.yaml` 同步），避免 pnpm 11 拒绝发布 <24h 的新 alpha 包。
8. **传递 peer 提升与用户 profile 优先级**：
   - 开发树：`devDependencies` 须覆盖 dev 树实际触达的全部 `@deepseek-ai/dsh-*` 传递 peer，以及 Cordis `4.3.0`、`cordis-plugin-group` `~1.3.0`、`cordis-plugin-include` `1.3.0`；一律以 `pnpm peers check` 输出为准。
   - 用户 profile 侧：`dsh-app-boot` 先取 profile 内 `node_modules` 副本；用户 profile 混版会导致启动致命错误。安装脚本自动运行 `scripts/check-profile-host-tree.mjs` 校验。
9. **右侧栏是 DSH 原生栏，插件只提供 tab 类型**（旧注释称 `§3.10`）：
   - 聊天里文件打开统一走 `ctx.sidebarRight.openResource(fileAddressFor(sessionId, cwd, path))`；每个 `TabDescriptor` 注册为原生 tab 类型 + `sidebar.right.pane.tab` keyed 槽；`editor` 认领 `dsh-resource://file/**`（按 A 节让出清单）并接管 `files` kind。
   - **注册必须等服务（`ctx.inject(['sidebarRightTabs'], cb)`），不能等槽声明**。
   - `SidebarRightGuideEntry.id` 必填且唯一；宿主 `GuideBody` 仅在条目 ≤4 时展示描述。
   - **原生注册账本不变量**（`tests/native/native-registration.spec.ts`）：清理循环必须跳过 `FILES_KIND`；注册半途失败必须回滚已注册 type 与槽位，不留孤儿 id。
   - **原生 tab 状态保留（`keepMounted: true`）**：记录只由 `surface.close` 与会话消失回收；多会话同号 tab 按 `sessionId::tabId` 记账；展开集权威在插件 store，不双份持久化。
   - **开始页接管（`guideTakeover`）**：通过 `sidebar.right.tab.guide` chain 条目替换宿主 `GuideBody`，保留 `data-sidebar-right-guide` / `data-sidebar-right-guide-entry` / `data-dsh-guide-grid` 选择器。
10. **自建 sidechat 种子与 inbox 补偿**：*随 0.2.3-alpha.4 自建 sidechat 退役而不再适用于生产路径*（官方 `remote.sidechat.fork` 接管）。如未来再构造自定义种子会话，仍须遵守 `meta.isSeeded: true` + `inheritedEventCount` 与 `inbox.clear()` 约束。
11. **官方 profile 渠道与展示元数据**：DSH 读的是 `package.json` 的 `dsh.bundle.patch` + `dsh.client` + `exports["./client"]` + `engines.dsh`（第三方社区 registry 渠道 `dsh.plugin.json` 已移除）。展示元数据要求：`package.json#icon` 为包内相对路径且在 `files` 中；`locale/en.json` 为发现基线；`exports` 暴露 `./locale/*.json` 与 `./package.json`（`tests/contracts/plugin-meta.spec.ts` 守护）。
12. **宿主版本兼容性是启动期硬约束**：宿主优先读 `package.json#engines.dsh`（当前 `>=0.4.0-rc.1 <0.5.0`），存在时由其独立裁决，14 条 DSH peer（`^0.4.0-rc.1`）不再参与放宽或收窄；Node 侧对应 `engines.node: ^24.22.3 || >=26.13.1`。`pnpm peers check` 只检 dev 树，不能替代 `test:mount` 启动预检。
13. **会话地址基准（#947 / #950 / #952）**：`dsh-resource://file/session/<sid>/<path>` 的相对路径基准是**会话 header cwd**，构造端与消费端统一经 `src/client/shell/address-base.ts` 的 `addressBaseOf(ctx, sessionId)` 解析为绝对路径；只有用户/插件意图的相对路径（文件树、路径输入、文档内链接）走活动 worktree 根（`useSessionRoot`）。工作区内 linked worktree 仅在 `--git-common-dir` 相等时采纳（`tests/files/worktree-address.spec.ts` / `tests/files/active-worktree.spec.ts` 守护）。

## C. 未保存草稿与宿主关闭路径

- 宿主没有「关闭前可取消」钩子；`ctx.sidebarRight.registerCloseHandler(kind, handler)` 仅作同步清理/flush 点，不可用 `throw` 冒充取消。
- 插件通过 `src/client/editor/editor-draft-backup.ts` 降低损失：草稿变脏按 1s 节流写 `localStorage`（key = `sessionId::path`，单条 200k / 总计 600k / 最多 8 条 FIFO），在 `registerCloseHandler('editor')` 与 `beforeunload` 立即 flush；重开提示恢复，保存/确认丢弃后删除备份。

## D. 客户端扩展契约

- **`chatFileMentions.forClosing`**（可选三参服务）：`(owner, sessionId, getFileTriggerProps?)`。包装时必须原样透传第三参并挂载 `contextMenuProps`；卸载时仅在 `service.forClosing === wrapped` 时恢复。
- **sidechat 原生 occurrence 身份**：`multiple` 开启时地址为 `sidebar://sidechat/<uuid>`，按 `(sessionId, contentId)` 绑定线程；关闭通过 `registerCloseHandler('sidechat', ...)` 清理归档，surface 释放时注销。
