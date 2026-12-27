## zh

- 🪟 **修复浮窗最大化后标题栏与缩回/关闭按钮落到桌面壳顶栏下方的问题，并强化缩回窗口化入口**：Windows 桌面壳用页面内的顶栏保留区（`html[data-windows-titlebar]` / `--dsh-frame-top-clearance`）而不是 Window Controls Overlay 时，浮窗与公开窗口宿主现在同时读取两路壳几何，最大化后标题栏、缩回与关闭操作完整可见可点；最大化态把原仅图标的还原按钮升级为带图标和「缩回窗口化」文字的按钮，全屏态自动归零保留带。

## en

- 🪟 **Fix maximized floating windows losing their title bar, restore and close controls under the desktop shell caption row, and add a labeled restore-window action**: when the Windows desktop shell reserves its caption row in the page (`html[data-windows-titlebar]` / `--dsh-frame-top-clearance`) instead of exposing Window Controls Overlay, floating windows and the public window host now honour both shell measurements, keeping the title bar, restore and close controls visible and clickable in maximized state; maximized windows replace the icon-only restore control with a labeled "Restore window" button, and the reserved strip collapses to zero in fullscreen.
