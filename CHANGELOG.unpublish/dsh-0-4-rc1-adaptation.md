## zh

- ⚡ **适配 DSH 0.4（0.4.0-rc.1）**：`engines.dsh` 与 14 条 DSH peer 抬到 `0.4.0-rc.1` 基线（`>=0.4.0-rc.1 <0.5.0` / `^0.4.0-rc.1`），Cordis `4.3.0`、schemastery `>=3.21.0 <4`，Node 基线对齐到 `^24.22.3 || >=26.13.1`（CI、release、安装脚本与文档同步）；关联服务键名迁移为 0.4 的 `:` 形态（`connection:authentication`、`remote:desktopFiles`、`remote:sidechat`、`remote:pluginManager`），线索工作区目录改读 `workspaceRegistry.environments.mainDirectory(workspace.defaultEnvironmentId)`（`Workspace.path` 已在 0.4 移除），LLM 类型扩展入口同步迁到 `@deepseek-ai/dsh-llm/types`。
  - 🩹 修复 DSH 0.4 下从文件面板打开 PDF、xlsx、docx 等宿主自有格式时提示「读取失败：path must be an absolute path」：文件地址按 0.4 契约在会话范围内保留绝对路径（可选 `?host=` 指定执行宿主），旧的相对地址仍可解析并按会话 cwd 还原。

## en

- ⚡ **DSH 0.4 (0.4.0-rc.1) support**: `engines.dsh` and all 14 DSH peers move to the `0.4.0-rc.1` baseline (`>=0.4.0-rc.1 <0.5.0` / `^0.4.0-rc.1`), with Cordis `4.3.0` and schemastery `>=3.21.0 <4`, and the Node baseline aligned to `^24.22.3 || >=26.13.1` (CI, release, installers and docs updated together). Associated service keys now use the 0.4 `:` form (`connection:authentication`, `remote:desktopFiles`, `remote:sidechat`, `remote:pluginManager`), the clue workspace directory is read from `workspaceRegistry.environments.mainDirectory(workspace.defaultEnvironmentId)` (`Workspace.path` was removed in 0.4), and LLM module augmentation moves to `@deepseek-ai/dsh-llm/types`.
  - 🩹 Fixed host-owned formats (PDF, xlsx, docx, …) failing to open from the file panel on DSH 0.4 with "path must be an absolute path": file addresses now keep the absolute path in the session scope per the 0.4 contract (with an optional `?host=` execution host), and legacy relative addresses still parse and resolve against the Session cwd.
