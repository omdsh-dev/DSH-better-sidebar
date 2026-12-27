# DSH 版本适配

> 插件与 DSH 宿主的版本绑定关系、抬基线清单，以及当前线生效的架构约束。
> 日常规则见 [AGENTS.md](../AGENTS.md)，开发细则见 [development.md](development.md)。

## 1. 当前基线

| 项 | 值 |
| --- | --- |
| 基线宿主 | **DSH 0.4.0-rc.1**（0.4 线；安装下限与 peer 同批对齐。v0.36.0 继续服务 0.3 线） |
| DSH peer 数量 | **14 条** `@deepseek-ai/dsh-*`，下限全部 `^0.4.0-rc.1` |
| devDependencies | 每条 DSH 包精确钉 `0.4.0-rc.1`（含传递 peer `@deepseek-ai/dsh-error` 等） |
| 伴随依赖 | Cordis peer `^4.3.0` / dev `4.3.0`、schemastery peer `>=3.21.0 <4`、group `~1.3.0`、include `1.3.0` |
| `engines.dsh` | **`>=0.4.0-rc.1 <0.5.0`**（`package.json`；字段存在时宿主只按它判定，peer 不再参与） |
| `engines.node` | **`^24.22.3 || >=26.13.1`**（与 `@deepseek-ai/dsh@0.4.0-rc.1` 对齐；CI / release 的 setup-node 钉 `24.22.3`） |
| 守护测试 | `tests/contracts/market-manifest.spec.ts`（peer 形状）+ `tests/contracts/dsh-baseline.spec.ts`（CI / 脚本 / 文档同版与 Node 基线） |

14 条 peer 里包含 `dsh-client-ui-input-trigger`（划选引用 chip 的 `ctx.inputTriggers` 服务）；新增 peer 必须同批更新本文件、指南与 README 的计数。

## 2. 支持线（用户侧）

| 用户的 DSH | 应安装的插件 |
| --- | --- |
| **0.4.0-rc.1+** | 工作树（0.4 适配，待发版） |
| **0.3.0-rc.1+** | **v0.36.0**（0.3 线稳定版） |
| **0.2.3-alpha.4+** | **v0.34.0-alpha.4**（alpha 线） |
| 0.2.3-alpha.3 | v0.34.0-alpha.3 |
| 0.2.3-alpha.2 | v0.34.0-alpha.1 |
| **0.2.2-rc.3+** | **v0.33.0**（稳定线） |
| 0.2.2-rc.2 | v0.32.1 |
| 0.2.2-rc.1 | v0.32.0 |
| 0.2.1-rc.1 ~ 0.2.1-rc.5 | v0.28.2 |
| 0.2.0-rc.2 | v0.26.1 |
| 0.1.7-rc.1 ~ 0.1.7 | v0.22.1 |

## 3. 为什么「一个构建只服务一条宿主线」

- 宿主预检先读 `package.json#engines.dsh`，字段存在时只按它判定；缺席才回退到逐个 `@deepseek-ai/dsh*` peer 的 `semver.satisfies(宿主版本, range, { includePrerelease: true })`，不满足即**整行静默禁用**。
- **0.x 的 caret 不跨 minor**：`^0.2.2-rc.1` 不接受 0.2.3，反之亦然。
- 结论：**抬基线必须同批抬 peer 下限与 `engines.dsh`**，旧宿主固定旧插件版本，不写运行时兼容层。

## 4. 抬基线动作清单

1. `pnpm peers check`：把失配的**传递** peer 提升进 `devDependencies`。
2. 扫宿主包产物的**裸 import 差集**（`pnpm peers check` 看不到裸 import 缺失）。
3. 对消费的宿主包做**类型面 diff**（重点 `ui-primitives` / `dsh-session` / `sidebar-right`）。
4. 复查**会话格式版本**（当前 4）、`SUBAGENT_DESCRIPTOR_VERSION`（当前 3）、web profile 的 `inject` 列表。
5. 同批同步：`.github/workflows/ci.yml`、`.github/workflows/release.yml`、`scripts/e2e-common.sh`、`scripts/install.sh` / `install.ps1`、`README.md` / `README_ZH.md`、`docs/external-plugin-guide.md`、本文件与 `AGENTS.md`；同步更新 `tests/contracts/dsh-baseline.spec.ts` 与 `tests/contracts/market-manifest.spec.ts`。
6. **Node 基线**：`package.json#engines.node` 与宿主 `engines.node` 对齐，CI / release 的 `actions/setup-node` 钉受支持版本（当前 `24.22.3`），安装脚本、e2e 提示与文档同步。

### 用户 profile 侧

- 用户 profile 若写了 `overrides: '@deepseek-ai/dsh-*'`，必须同批抬高，否则旧副本会遮蔽 bundle 导致 `settings` 永久 `pending` 或 `DesktopHostFatalError`。
- 症状排查：宿主日志中的 `disabling profile plugin row` 与 `pending (waiting for service: …)`。
- `scripts/install.sh` / `install.ps1` 装完会自动跑 `scripts/check-profile-host-tree.mjs` 检测混合版本并打印修复命令。

## 5. 当前线生效的关键架构结论（0.4.0-rc.1）

- **准入与安全**：HTTP/WS 准入只调 `ctx.connection.admit(req)`，在 `ctx.inject(['connection:authentication'])` 子 fiber 中执行（0.4 起关联服务键名用 `:`，属性访问 `ctx.connection.authentication` 不变），读返回对象上的 `rejection`；服务缺席直接抛错，不保留旧回退；不依赖已移除的 `dsh-invariants`。
- **Client 包 `/client` 拆分**：所有 `@deepseek-ai/dsh-client-*` 浏览器组件必须从 `/client` 子路径 import（根入口仅为宿主侧空 `apply`）；`vitest.config.ts` 将 `dsh-client-ui-primitives/client` 与 `dsh-client-ui-slots/client` alias 到包内 `src/client/index.ts`，生产构建保持 external。
- **会话接口与测试夹具**：`@deepseek-ai/dsh-session` 只保留接口，运行时实现移至 `@deepseek-ai/dsh-session-data` / `@deepseek-ai/dsh-session-store`。0.3.0 起 `ArraySessionData` 必须绑定创建它的 `sessionData` 服务，单测的 detached fixture 传一个只服务 append/read 的显式 stand-in（`tests/helpers/session-fixture.ts`）。
- **桌面文件能力**：0.3.0 删除了 `remote.session` 上的 `canOpenWorkspacePath` / `workspacePathApplications` / `openWorkspacePath`；「在外部应用打开 / 在文件管理器显示」改走桌面文件 Remote 的 `canOpen` / `applications` / `open`，`src/client/index.tsx` 的 inject 只声明 `remote`。每个 Remote 命名空间都是独立的 Cordis 服务，**必须按服务全名 `ctx.get('remote:desktopFiles')` 读取**（0.4 起键名用 `:`，属性访问 `ctx.remote.desktopFiles` 不变）：`ctx.get('remote').desktopFiles` 会命中注入闸门抛错，再被守卫吞成「无此能力」，表现为「在外部应用打开」静默消失。
- **侧边对话入口**：官方插件自带的 guide 卡片会在没有已开始轮次的会话上留下长期「正在打开对话…」页签，本插件在兼容的官方插件生效时隐藏该重复卡片，统一由自己的 Side Chat 卡片一键 fork；失败提示按 `session/fork-unavailable`（无轮次）、接口不可用（版本过旧）与其他错误区分。
- **侧边对话（Sidechat）**：自建转录路线已退役；入口统一走官方 `remote.sidechat.fork`（属性访问不变）并打开 `dsh-resource://sidechat/session/<child>`。兼容性以 `sidebarRightTabs` 的 `sidechat` 类型**同时**确认 `remote.sidechat.fork`（按服务全名 `ctx.get('remote:sidechat')` 探测）与插件管理服务 `ctx.get('remote:pluginManager')`；只有旧版 tab 类型、缺少 Remote 的插件判定为过旧；旧版插件或已装版本与宿主 release version 不符时给出「请重装」引导并调用 `removeBundle` → 按宿主精确版本 `installBundle(expected)`，未安装官方插件时提供安装页。

## 6. 0.4 线适配要点（0.4.0-rc.1）

- **依赖基线**：14 条 DSH peer / devDependencies 抬到 `0.4.0-rc.1`（`^0.4.0-rc.1` / 精确 `0.4.0-rc.1`），Cordis `4.3.0`、schemastery `>=3.21.0 <4`、group `~1.3.0`、include `1.3.0`；`engines.dsh` 为 `>=0.4.0-rc.1 <0.5.0`。版本号仍为 `0.36.0`，发版由维护者处理。
- **关联服务键名改用 `:`**：`remote:<ns>`、`connection:authentication`、`uiSession:<name>`。属性访问 `ctx.remote.x` / `ctx.connection.authentication` 不变。0.4 运行时仍静默规范化旧 `.` 键名，但该兼容将在后续破坏性发布移除；本线源码（含 `viewer-plugin-install.ts`）、测试夹具与 `scripts/check-clue-artifact.mjs` 已全部迁移到 `:`。
- **`Workspace.path` 移除**：工作区目录改为 `ctx.workspaceRegistry.environments.mainDirectory(workspace.defaultEnvironmentId)`。本线统一由 `src/clues/tools.ts` 的 `resolveWorkspaceDirectory` 解析，供 `installClues`、`installClueActions` 与线索读取（`requestedWorkspaceScope` / `boundedWorkspaceScopes`）共用，并对结构测试夹具保留旧 `Workspace.path` 回退；`workspaceRegistry.resolveByPath` 与客户端 `WorkspaceView.path`（快照 `items[].path`）不变。
- **LLM 类型扩展入口**：`declare module '@deepseek-ai/dsh-llm'` 迁到 `'@deepseek-ai/dsh-llm/types'`（`src/shared/llm-request-source.ts`、`src/clues/context/injection.ts`）。
- **Node 基线**：`engines.node` 跟随 `@deepseek-ai/dsh@0.4.0-rc.1` 抬到 `^24.22.3 || >=26.13.1`；CI / release 的 `setup-node` 钉 `24.22.3`，安装脚本与 e2e 提示、README / 本文件 / `AGENTS.md` 同步。
- **不涉及本插件调用面的 0.4 破坏性变更**：`agentCarrier` 导出移除、`agent/request-error` → `agent/request-finish`、`ctx.on/once` 第三参改 `EventOptions`、`JobRegistry.detach()` 均未被本插件使用。
