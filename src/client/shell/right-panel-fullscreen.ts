/**
 * 宿主右侧面板是否处于**全屏**，镜像到 `<body>` 的
 * `data-dsh-sidebar-fullscreen`。
 *
 * 这条状态早先直接写在 CSS 里：`body:has([data-sidebar-right-panel="fullscreen"])
 * .bottomPanel`。语义没错，代价错：`:has()` 的失效集合只能**向上**标脏，而 body
 * 是任何一次 DOM 变更的祖先，于是流式输出的每一帧都要重新求值这条规则、并把
 * `.bottomPanel` 的后代重新匹配一遍 —— 单次 DOM 变更的样式重算被抬到 40-51ms
 * （issue #1365 实测；同一页面删掉 `:has()` 规则后 1.6-4.2ms）。layout.css 当年
 * 因为同样的原因把 `:has()` 换成了 `[data-dsh-center-col]` 标签，这里走同一条路。
 *
 * 镜像而不自建状态：宿主的 `data-sidebar-right-panel` 是**唯一权威**（普通态
 * `"push"`、全屏态 `"fullscreen"`，被保留的会话还会留下不可见的副本）。本模块
 * 只镜像当前会话的面板；会话或面板归属未知时仍按全屏标记判断。
 *
 * 观察面刻意只取**属性变更**：`attributeFilter` 在事件产生前就过滤掉其它属性，
 * 别的属性再怎么变都不产生回调。进入/退出全屏正是宿主在同一个面板元素上翻属性
 * 值，这是唯一的热路径。面板元素的整体挂载/卸载不在观察面上 —— 宿主为保留的
 * 会话保留面板副本（实测元素不随会话切换消失）；真要漏一次，下一次属性变更或
 * 插件重新激活时的初次读取会纠正它。
 */

/** 宿主面板的态属性（普通态 `push`、全屏态 `fullscreen`）。 */
const HOST_PANEL_ATTR = 'data-sidebar-right-panel'
const HOST_SESSION_ATTR = 'data-sidebar-right-session'

/** 全屏态选择器：与原 `body:has(...)` 规则的参数逐字一致。 */
const FULLSCREEN_SELECTOR = `[${HOST_PANEL_ATTR}="fullscreen"]`

/** 本模块写到 `<body>` 上的标签（sidebar.module.css 据此收起工作台）。 */
export const FULLSCREEN_BODY_ATTR = 'data-dsh-sidebar-fullscreen'

/**
 * 读一次宿主面板的全屏态并同步到 `<body>`。`<body>` 缺席（SSR、极端环境）
 * 时什么都不做。
 * @returns 当前是否全屏。
 */
export function syncRightPanelFullscreen(ownerSessionId?: string): boolean {
  const body = typeof document === 'undefined'
    ? null
    : document.body
  if (body === null)
    return false
  const fullscreen = Array.from(document.querySelectorAll(FULLSCREEN_SELECTOR)).some((panel) => {
    const sessionId = panel.getAttribute(HOST_SESSION_ATTR)
    return ownerSessionId === undefined || !sessionId || sessionId === ownerSessionId
  })
  // 只有答案**变了**才动 DOM：这个标签每写一次都是一次 body 属性变更，而 body
  // 的属性变更会让 `.bottomPanel` 那一族后代失效 —— 正是本模块要省掉的开销。
  if (fullscreen === body.hasAttribute(FULLSCREEN_BODY_ATTR))
    return fullscreen
  if (fullscreen)
    body.setAttribute(FULLSCREEN_BODY_ATTR, '')
  else body.removeAttribute(FULLSCREEN_BODY_ATTR)
  return fullscreen
}

/**
 * 开始把宿主的全屏态镜像到 `<body>`：立刻读一次，此后只在该属性变化时重读。
 * @returns 拆掉观察者并抹掉自己写的标签（侧栏卸载 / 插件停用时调用）。
 */
export function installRightPanelFullscreenFlag(getOwnerSessionId?: () => string | undefined): () => void {
  const doc = typeof document === 'undefined'
    ? undefined
    : document
  if (doc === undefined)
    return () => {}
  const clear = (): void => { doc.body?.removeAttribute(FULLSCREEN_BODY_ATTR) }
  const sync = (): void => { syncRightPanelFullscreen(getOwnerSessionId?.()) }
  sync()
  // 没有 MutationObserver 的环境（老引擎、部分测试运行时）退化成「装一次」：
  // 标签仍是权威值，只是不会跟着宿主翻。
  if (typeof MutationObserver === 'undefined')
    return clear
  const watcher = new MutationObserver(sync)
  watcher.observe(doc.documentElement, {
    attributes: true,
    subtree: true,
    attributeFilter: [HOST_PANEL_ATTR, HOST_SESSION_ATTR],
  })
  return () => {
    watcher.disconnect()
    clear()
  }
}
