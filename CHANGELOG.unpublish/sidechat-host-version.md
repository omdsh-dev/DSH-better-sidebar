## zh

- 🩹 **侧边对话一键安装会装入与运行中 DSH 版本匹配的官方插件**（[#1423](https://github.com/omdsh-dev/DSH-better-sidebar/issues/1423)）：此前候选表硬编码旧基线并最终退回裸包名，在 DSH 0.3.0-rc.2 上会装入 registry `latest` 指向的 0.2.3-alpha.3 空壳（缺少 `remote.sidechat`，点击后只报控制台错误）。现在从客户端启动清单读取运行中宿主版本，按宿主精确版本请求官方 sidechat 并让宿主校验 `expected` 版本，仅在精确版本失败时回退到 `next` 标签；所有候选都不匹配时显式报错，不再安装旧版；已安装版本与宿主不符时也不会误报就绪或启用。
  - 🧪 测试：`tests/sidechat/sidechat-install.spec.ts` 覆盖宿主版本来自注入模块系统 / 启动清单、宿主固定 `installTarget`、`next` 回退、显式失败及拒绝启用不匹配版本。

## en

- 🩹 **Installing official side chat by one click now picks the release matching the running DSH Host** ([#1423](https://github.com/omdsh-dev/DSH-better-sidebar/issues/1423)): the candidate list hard-coded an old baseline and ended with the bare package name, so on DSH 0.3.0-rc.2 it installed the 0.2.3-alpha.3 shell behind the registry's `latest` tag (no `remote.sidechat`; clicking only logged an error to the console). The installer now reads the running Host version from the client boot manifest, asks for the exact matching official side-chat release with the Host's `expected` pin, falls back to the `next` tag only when that exact spec fails, and reports an explicit error when no candidate matches instead of installing the old shell; an installed version that does not match the Host is neither reported ready nor enabled.
  - 🧪 Tests: `tests/sidechat/sidechat-install.spec.ts` covers the Host version read from the injected module system / boot manifest, a host-pinned `installTarget`, the `next` fallback, the explicit failure, and refusal to enable a mismatched version.
