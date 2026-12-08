# 配对远端下文件下载 403：让 HTTP 路由自己点名 `/remote` 通道

## 现象与复现

- 手机经 `@linxin666/dsh-remote-web-ui` 配对后，在侧边栏文件树里对任一文件点「下载」，
  浏览器整页变成一行纯文本 `forbidden`（HTTP 403），GUI 被替换，只能后退返回。
- 同类入口一起坏：查看器里的下载链接（会存成一个内容为 `forbidden` 的文件）、
  「压缩并下载」、HTML 预览的「在浏览器中打开」。
- 对照：同一页面里的图片显示正常（`<img src="/sidebar/file?…">`），桌面回环
  （`127.0.0.1`）下同样操作也正常。

复现（DSH 0.2.2-rc.5 + 插件 0.4.21 / 0.33.0，本机 3081，Host 取中继域名）：

| 请求 | 结果 |
| --- | --- |
| `GET /sidebar/file?…&download=1` | **403 `forbidden`** |
| `GET /remote/sidebar/file?…&download=1` + `dsh_pair` cookie | **200**，`content-disposition: attachment` |
| `GET /sidebar/archive?…` | **403 `forbidden`** |
| `GET /remote/sidebar/archive?…` + cookie | 404 `unknown or expired archive`（已进入 sidebar 逻辑） |

## 根因

1. 下载是**顶层导航**：`FileTree.downloadFile()` 造一个 `<a href>` 再 `click()`，
   查看器里是 `<a href download>`，压缩下载是 `<a download>`，HTML 预览是 `window.open`
   —— 没有一条走 `fetch`。
2. 远程通道的改写只挂在 `fetch` / `EventSource` / `WebSocket` /
   `img·script·iframe.src` 上（`remote-web-ui` 的引导补丁与浏览器半区）。导航带不上
   页面自设的请求头，所以它既拿不到 `x-dsh-remote-device`，也没被改写到 `/remote`。
3. 请求以裸路径到达宿主：`/sidebar/file` 处理器先跑 `fence(req)` →
   `connection.admit` → 中继/局域网 Host 不是受信权威，且手机路径根本没有宿主浏览器
   认证 cookie（配对页是无 cookie 的 `/pair-app`）→ 403，body 就是 `forbidden`。

## 修复

`src/client/host-route-url.ts`：

- 新增 `channelRoutePrefix()`：读取页面全局 `__DSH_REMOTE_CHANNEL_BOOT__`（远程通道
  seat，通道安装期间存在、退役时删除），在场时返回 `/remote`，否则返回空串。
  只读字符串全局，不 import 对方任何值——本包对可能缺席/退役/被替代的插件保持零编译期依赖。
- 新增 `hostNavigationUrl()`：**导航**专用的解析器，补该前缀且幂等（调用方已写
  `/remote/` 就不再叠加）。`api.ts` 的 `fileUrl()`（下载与媒体）、`archiveDownloadUrl()`、
  `htmlUrl()` 改走它。
- `hostRouteUrl()` **刻意不加前缀**：它解析的是被 fetch 的路由。通道的 fetch 补丁只重写
  它认识的裸路径，并且顺手附上无 cookie 模式所需的 `x-dsh-remote-device`；预先把路径
  改写成 `/remote/…` 会让补丁跳过这条分支、丢掉设备凭据——那是把「下载 403」换成
  「禁 cookie 的配对页面整个 API 都 401」，得不偿失。
- `hostWebSocketUrl()` 同样不加：通道只注册了固定几条升级路由
  （`/remote/sidebar/ws/terminal`、`agent-terminals`、`agent-opens`、`/api/remote.mux`、
  `/api/dsh-ssh/terminal`），`/sidebar/ws/fs-watch` 与 `/sidebar/ws/sidechat` 不在名单里，
  加前缀只会把 403 换成 404。

## 取舍

- **为什么不是 fetch → blob**：能带上设备头（禁 cookie 的场景也能下），但整个文件会进
  标签页内存——压缩下载当初从 blob 改成锚点就是为这个；iOS 的 blob 下载还有文件名与
  落地目录的怪癖。导航 + cookie 是唯一能流式、能保住 `Content-Disposition` 的路径。
- **为什么不把前缀塞进 `hostRouteUrl()`**：那会同时命中 JSON API、上传、写盘这些被 fetch
  的路由，在禁 cookie 的配对流程里把设备凭据弄丢（见上）。宁可多一个只服务导航的解析器，
  也不让 fetch 路径的凭据语义变得依赖调用方有没有手滑加过前缀。
- **禁 cookie 的配对流程仍无解**：导航带不了 `x-dsh-remote-device`，只能依赖
  `dsh_pair` cookie。要做就得是「fetch 换一次性票据 → 导航带 `?ticket=`」的能力 URL，
  属于新安全面，未在本轮引入。
- **不修的部分**：`/sidebar/ws/fs-watch` 与 `/sidebar/ws/sidechat` 仍不在通道的升级
  名单里（远端下文件树不自动刷新、sidechat 推送不通），这只能由通道侧补；通道还丢弃
  `range`，大文件无法续传。

## 验证

- `tests/base-path.spec.ts` 新增四例：前缀下四类 HTTP 路由的精确形状、重复前缀不叠加、
  WebSocket 不被改写、通道退役后回到裸路径，以及服务面对外部插件同样生效。
- 现有「无通道」断言全部保持原样，证明回环、反代、桌面壳三种部署行为未变。
