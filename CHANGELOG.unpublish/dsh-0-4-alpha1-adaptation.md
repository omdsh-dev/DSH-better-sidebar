## zh

- ⚡ **适配 DSH 0.4（0.4.0-alpha.1）**：`engines.dsh` 与 14 条 DSH peer 抬到 `0.4.0-alpha.1` 基线（`>=0.4.0-alpha.1 <0.5.0` / `^0.4.0-alpha.1`），devDependencies、CI 与安装脚本同步；关联服务键名迁移为 0.4 的 `:` 形态（`connection:authentication`、`remote:desktopFiles`、`remote:sidechat`、`remote:pluginManager`），线索工作区目录改读 `workspaceRegistry.environments.mainDirectory(workspace.defaultEnvironmentId)`（`Workspace.path` 已在 0.4 移除）。

## en

- ⚡ **DSH 0.4 (0.4.0-alpha.1) support**: `engines.dsh` and all 14 DSH peers move to the `0.4.0-alpha.1` baseline (`>=0.4.0-alpha.1 <0.5.0` / `^0.4.0-alpha.1`), with devDependencies, CI and installers synced. Associated service keys now use the 0.4 `:` form (`connection:authentication`, `remote:desktopFiles`, `remote:sidechat`, `remote:pluginManager`), and the clue workspace directory is read from `workspaceRegistry.environments.mainDirectory(workspace.defaultEnvironmentId)` (`Workspace.path` was removed in 0.4).