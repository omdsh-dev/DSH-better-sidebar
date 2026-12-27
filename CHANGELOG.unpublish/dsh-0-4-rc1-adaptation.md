## zh

- 适配 DSH 0.4.0-rc.1：宿主基线下限抬到 `0.4.0-rc.1`（`engines.dsh: >=0.4.0-rc.1 <0.5.0`），旧版 0.3 用户继续使用 v0.36.0。
  - 修复在 DSH 0.4 下从文件面板打开 PDF、xlsx、docx 等宿主自有格式时提示「读取失败：path must be an absolute path」的问题：文件地址按 0.4 契约在地址内保留绝对路径（可选 `?host=` 指定执行宿主），旧的相对地址仍可解析并按会话 cwd 还原。
  - 修复 DSH 0.4 移除 `Workspace.path` 后，线索与草稿的本地路径注入被跳过的问题：主目录改从 `workspaceRegistry.environments.mainDirectory` 读取。

## en

- Adapted to DSH 0.4.0-rc.1: the host baseline moves to `0.4.0-rc.1` (`engines.dsh: >=0.4.0-rc.1 <0.5.0`), while users on the 0.3 line keep v0.36.0.
  - Fixed opening host-owned formats (PDF, xlsx, docx, …) from the file panel on DSH 0.4 failing with "path must be an absolute path": file addresses now keep the absolute path in the session scope per the 0.4 contract (optional `?host=` selects a remote execution host), and legacy relative addresses still parse and resolve against the Session cwd.
  - Fixed clue and draft local-path injection being skipped after DSH 0.4 removed `Workspace.path`: the main directory now comes from `workspaceRegistry.environments.mainDirectory`.
