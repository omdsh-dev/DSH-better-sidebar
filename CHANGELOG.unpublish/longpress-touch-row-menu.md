## zh

- 📱 **触屏长按文件行弹出行菜单**：iOS Safari 从不为"按住"派发 `contextmenu`，手机也没有右键，行菜单（复制路径 / 引用 / 下载 / 新建…）在 iPhone 上一直打不开。现在按住任意文件行、目录行或工作区根行 480 毫秒，打开的就是右键那份行菜单（菜单就锚定在被按的行上）；手指移动超过约 10 像素按滚动处理并取消按压，菜单弹出后 iOS 补发的那一次点击会被吃掉一次、不会顺带打开文件。桌面右键路径一字未变，列表滚动不受影响。
  - 🧪 测试：`tests/files/file-tree-longpress-menu.spec.tsx` 覆盖长按开菜单与锚点、快速轻点不弹菜单且照常打开文件、移动超阈值取消、桌面右键不回归、根行长按拿到目录菜单、卸载后按压计时器不留悬挂触发。

## en

- 📱 **Long-pressing a row on touch opens the row menu**: iOS Safari never dispatches `contextmenu` for a held finger and a phone has no right-click, so the row menu (copy path / reference / download / new…) was unreachable on iPhone. Holding any file row, directory row or the workspace root row for 480 ms now opens the same menu the right-click offers, anchored to the pressed row; sliding the finger ~10 px counts as a scroll and cancels the press, and the single click iOS delivers after the press is eaten once so the file is not opened as well. Desktop right-click behavior and list scrolling are untouched.
  - 🧪 Tests: `tests/files/file-tree-longpress-menu.spec.tsx` covers the press opening the menu on the pressed row, a quick tap opening no menu (and still opening the file), the move-past-slop cancel, the right-click path, the root row's directory menu, and no live press timer after unmount.
