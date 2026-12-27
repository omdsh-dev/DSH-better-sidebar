## zh

- ⚡ **适配 DSH 0.4（0.4.0-rc.1）**：`engines.dsh` 与 14 条 DSH peer 抬到 `0.4.0-rc.1` 基线（`>=0.4.0-rc.1 <0.5.0` / `^0.4.0-rc.1`），Cordis `4.3.0`、schemastery `>=3.21.0 <4`，Node 基线对齐到 `^24.22.3 || >=26.13.1`（CI、release、安装脚本与文档同步）；关联服务键名迁移为 0.4 的 `:` 形态（`connection:authentication`、`remote:desktopFiles`、`remote:sidechat`、`remote:pluginManager`），线索工作区目录改读 `workspaceRegistry.environments.mainDirectory(workspace.defaultEnvironmentId)`（`Workspace.path` 已在 0.4 移除），LLM 类型扩展入口同步迁到 `@deepseek-ai/dsh-llm/types`。

## en

- ⚡ **DSH 0.4 (0.4.0-rc.1) support**: `engines.dsh` and all 14 DSH peers move to the `0.4.0-rc.1` baseline (`>=0.4.0-rc.1 <0.5.0` / `^0.4.0-rc.1`), with Cordis `4.3.0` and schemastery `>=3.21.0 <4`, and the Node baseline aligned to `^24.22.3 || >=26.13.1` (CI, release, installers and docs updated together). Associated service keys now use the 0.4 `:` form (`connection:authentication`, `remote:desktopFiles`, `remote:sidechat`, `remote:pluginManager`), the clue workspace directory is read from `workspaceRegistry.environments.mainDirectory(workspace.defaultEnvironmentId)` (`Workspace.path` was removed in 0.4), and LLM module augmentation moves to `@deepseek-ai/dsh-llm/types`.
