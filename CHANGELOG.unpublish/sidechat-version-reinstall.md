## zh

- 🩹 **官方侧边对话插件版本与当前 DSH 不匹配时，侧边对话页直接提示「请重装」**：此前只在点「安装并启用」时返回 `incompatible-installed-version` 失败码，或对旧版 tab-only 插件只给「打开插件管理」；现在按 `listBundles` 的已装版本与宿主 release version 比对，不匹配时就显示版本号和「重装」按钮。点击后先 `removeBundle` 再按宿主精确版本 `installBundle`（带 `expected` 钉版）并提示刷新页面。
  - 🧪 测试：`tests/sidechat/sidechat-install.spec.ts` 覆盖版本比对与 `removeBundle → installBundle` 的重装路径、卸载失败即停止；`tests/sidechat/sidechat-home.spec.tsx` 覆盖版本不匹配态、「请重装」按钮与重装完成提示。

## en

- 🩹 **The Side chat page now says "reinstall" when the official side chat plugin version does not match the running DSH**: previously a click on "Install and enable" could only fail with `incompatible-installed-version`, and a legacy tab-only plugin only offered "Open plugin manager". The page now compares the installed bundle version from `listBundles` with the Host release version; on a mismatch it shows both versions and a "Reinstall" button that calls `removeBundle` then `installBundle` at the Host's exact version (with the `expected` pin), then asks to reload the page.
  - 🧪 Tests: `tests/sidechat/sidechat-install.spec.ts` covers the version comparison and the `removeBundle → installBundle` reinstall path (stopping when removal fails); `tests/sidechat/sidechat-home.spec.tsx` covers the mismatch state, the reinstall button, and the completion notice.
