## zh

- ⚡ **修复新会话首轮线索注入读取设置时重复查询全局设置描述、拉长 Host 心跳的问题**（[#1475](https://github.com/omdsh-dev/DSH-better-sidebar/issues/1475)）：单次偏好读取（以及编辑保存后的回读）现在只向宿主查询一次设置描述，不再重复触发两次 `settings.describe()`，同时保留编辑时的 revision 校验与「条目暂时缺失不当作显式关闭」的既有语义。
  - 🧪 测试：`tests/core/settings-face.spec.ts` 覆盖一次 `readPrefs()` / `get()` / `update()` 只触发一次全局描述、编辑仍校验 revision，以及重挂载期间条目缺失或读取报错不注销已开放工具。

## en

- ⚡ **Fixed first-turn clue injection reading settings triggering the global settings description twice and stretching Host heartbeats** ([#1475](https://github.com/omdsh-dev/DSH-better-sidebar/issues/1475)): one preference read (and the post-save re-read in update) now queries the host settings description only once instead of triggering `settings.describe()` twice, while keeping the revision guard on edits and the existing "a temporarily absent entry is not an explicit off" semantics.
  - 🧪 Tests: `tests/core/settings-face.spec.ts` covers one `readPrefs()` / `get()` / `update()` triggering a single global description call, revision validation on edits, and not unregistering the live tool when the row is temporarily missing or the read throws during remount.
