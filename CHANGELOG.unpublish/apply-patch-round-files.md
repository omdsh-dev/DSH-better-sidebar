## zh

- 🩹 **Git「本轮文件」现在会按文件展示 `apply_patch` 的变更**（[#1420](https://github.com/omdsh-dev/DSH-better-sidebar/issues/1420)）：此前 DSH 0.3 的 `apply_patch` 工具不在文件操作识别名单里，一次补丁修改多个文件时列表只剩读取记录。现在会解析补丁中的新增、修改、删除与移动，新增文件归类为「写入」，其余归类为「编辑」，并按文件拆成独立行；点击任一行可预览该文件对应的 diff，删除文件使用结果元数据中的变更文本还原预览，失败的补丁也会标记在受影响的文件行上。Windows 会话目录下的操作路径也会统一为反斜杠，不再混用两种分隔符。
  - 🧪 测试：`tests/git/changes-ops.spec.ts` 覆盖多文件拆分、移动、删除元数据、失败传播与 PTC；`tests/git/changes-tab.spec.tsx` 覆盖本轮文件行、计数与逐文件预览。

## en

- 🩹 **Git → Session files now lists `apply_patch` changes per file** ([#1420](https://github.com/omdsh-dev/DSH-better-sidebar/issues/1420)): DSH 0.3's `apply_patch` tool was missing from the file-operation allowlist, so a patch touching several files left the lens showing only reads. The patch is now parsed into added, updated, deleted and moved files: additions appear as Write and the rest as Edit, split into one row per file; clicking a row previews that file's diff, deletions recover their preview text from result metadata, and failed patches mark every affected file row as errored. Operation paths under a Windows session directory now use backslashes consistently instead of mixing both separators.
  - 🧪 Tests: `tests/git/changes-ops.spec.ts` covers multi-file splitting, moves, deletion metadata, error propagation and PTC; `tests/git/changes-tab.spec.tsx` covers the session-file rows, counts and per-file previews.
