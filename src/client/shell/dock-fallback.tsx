import type { ReactNode } from 'react'
import type { SidebarStore } from './state.ts'
/**
 * 空白会话专用的底部工作台开关（issue #698 / #623 / #989）。
 *
 * blank 会话里宿主不渲染会话头，本插件挂在 `header.utilities` 的入口随之不可达；
 * 这里把同一个开关以 `position: fixed` 放到宿主「Open right sidebar」按钮的**左侧紧邻**
 * （按该按钮的 rect 对齐，随窗口 resize 与 DOM 变化重对齐）。宿主右侧面板展开时
 * 那个座位搬进面板内部，入口改锚**面板左缘**——blank 会话里它是唯一一个入口，
 * 展开态藏掉就等于「先开右栏就再也打不开底部工作台」（#989，与 #1053 同一口径）。
 *
 * **重对齐只在入口真的渲染时发生**（v0.25 的稳态开销治理 + #1297）：正常会话里本组件
 * 返回 `null`，而 `measure()` 的让位走查要做命中测试——观察挂在早退之前时，一个看不见的
 * 入口会一直烧着这些测量。空闲时不再每 500ms 强制布局：位置跟着 resize 与相关 DOM
 * 变化走，漏掉的 CSS 漂移才靠一条低频兜底表补测。窗口 resize 监听则是常驻的（见下面
 * 的 effect）：入口没渲染时仍要知道会话头那套入口还在不在。
 *
 * **相位不足以判定互斥**：相位是每 1s 轮询来的，而会话头的入口由宿主在它认为合适的
 * 时机渲染，两者之间必然有窗口；相位读取失败时还会按「非 blank」降级，一个从未成功
 * 读到的会话可能一直停在 blank。而两套入口在版面上是**同一个位置**——真同时在场就是
 * 精确重叠成一团。所以除了相位，再加一条与相位无关的兜底：**会话头那套入口只要真的
 * 在 DOM 里，备用入口就让位**（`data-dsh-bottom-toggle` 不在 `[data-dsh-dock-fallback]`
 * 内的那个）。
 */
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import { useRightPanelOpen } from './right-panel-open.ts'
import { useSessionPhase } from './session-phase.ts'
import css from './shell.module.css'
import { BottomDockToggle } from './sidebar.tsx'

/** 按钮尺寸与宿主展开按钮一致（28px），间距 8px。 */
const BUTTON_SIZE = 28
const GAP = 8

/** 让位时的搜索步长（像素）：够细以免跨过窄芯片，够粗以免几百次命中测试。 */
const STEP_PX = 4

/** 漏掉 DOM 事件时的兜底重对齐间隔。空闲页不再按 500ms 做命中测试。 */
const REALIGN_MS = 2500

const DOCK_WATCH_SELECTOR = '[data-sidebar-right-expand], [data-sidebar-right-toggle], [data-sidebar-right-panel], [data-dsh-bottom-toggle], [data-animating]'

/** 让位走查的步数上限：100 步 × 4px = 400px。 */
const MAX_RETREAT_STEPS = 100

/**
 * 整个槽位是否空着——**必须采样多个点**。
 *
 * 只测中心点是不够的：槽位宽 28px，中心空着不代表左右两边不压着邻居
 * （实测中心判空、box 却压在 Split/Fullscreen 上）。这里沿水平方向采 5 个点，
 * 全部未被占才算空。
 * @param left - 槽位左边（视口坐标）。
 * @param top - 槽位上边（视口坐标）。
 * @returns 整格都空时为 true。
 */
function slotFree(left: number, top: number, size: number): boolean {
  const cy = top + size / 2
  for (const dx of [2, 8, size / 2, size - 8, size - 2]) {
    if (slotOccupied(left + dx, cy))
      return false
  }
  return true
}

/** 超过这个宽度就认为它是「背景板」而不是占位控件（不透明整行容器不算占位）。 *//** 超过这个宽度就认为它是「背景板」而不是占位控件（不透明整行容器不算占位）。 */
const MAX_OCCUPANT_W = 300

/**
 * 会话头那套入口现在是否在 DOM 里（备用入口自身不算）。
 * @returns 只要存在一个不在 `[data-dsh-dock-fallback]` 里的
 *  `[data-dsh-bottom-toggle]` 就为 true。
 */
function headerEntryPresent(): boolean {
  return [
    ...document.querySelectorAll('[data-dsh-bottom-toggle]'),
  ]
    .some(element => element.closest('[data-dsh-dock-fallback]') === null)
}

/**
 * 该槽位是否被宿主的东西占着。
 *
 * **用命中测试，不猜宿主的 DOM 形状**：早先的版本把「占位」定义成
 * `button, [role="button"]`，而右侧栏的**页签芯片**未必是这两者——于是页签一多，
 * 让位会在芯片上停下来（tab 多的时候位置就错）。`elementsFromPoint` 直接把该点下面
 * 的整摞元素交出来，芯片、图标、文字都跑不掉，与宿主用什么标签、什么类名无关。
 *
 * 判定为「占着」的条件：这一摞里存在一个**不透明**或**可交互**的元素（我们自己的
 * 外壳、`html`/`body` 除外）。只负责排版的透明容器（会话头的 titleRow、面板的
 * tabStrip 外框等）不算。
 * @param cx - 槽位中心 x（视口坐标）。
 * @param cy - 槽位中心 y（视口坐标）。
 * @returns 被占时为 true。
 */
function slotOccupied(cx: number, cy: number): boolean {
  // jsdom（单测）没有命中测试，退回按元素 rect 判定；真实浏览器一律走命中测试。
  if (typeof document.elementsFromPoint !== 'function')
    return slotOccupiedByRect(cx, cy)
  const stack = document.elementsFromPoint(cx, cy)
  return stack.some((element) => {
    if (element.closest('[data-dsh-dock-fallback]') !== null)
      return false
    if (element === document.body || element === document.documentElement)
      return false
    if (element.matches('button, a, input, select, textarea, [role="button"], [role="tab"], [role="menuitem"], [role="link"]'))
      return true
    // 不透明**小控件**（页签芯片的底、图标胶囊等）才算占位。整行的容器——会话头
    // 的 titleRow、面板的 tabStrip、面板本体——底也是不透明的，但它们只是背景板：
    // 把整行判成占位会让入口一路退到屏幕中间（实测退到 x=530）。
    const box = element.getBoundingClientRect()
    if (box.width > MAX_OCCUPANT_W)
      return false
    const background = getComputedStyle(element).backgroundColor
    return background !== '' && background !== 'transparent' && background !== 'rgba(0, 0, 0, 0)'
  })
}

/**
 * 命中测试缺席时（jsdom）的占位判定：拿同排宿主按钮的 rect 做相交测试。
 * 真实浏览器不会走这条路径（见 {@link slotOccupied}）。
 * @param cx - 槽位中心 x（视口坐标）。
 * @param cy - 槽位中心 y（视口坐标）。
 * @returns 被占时为 true。
 */
function slotOccupiedByRect(cx: number, cy: number): boolean {
  return [
    ...document.querySelectorAll('button, [role="button"]'),
  ]
    .filter(element => !element.hasAttribute('data-dsh-bottom-toggle'))
    .map(element => element.getBoundingClientRect())
    .filter(box => box.width > 4 && box.height > 4)
    .some(box => cx > box.left - GAP / 2 && cx < box.right + GAP / 2
      && cy > box.top && cy < box.bottom)
}

/**
 * 右侧栏展开时的锚点：**面板自身的左缘**（而不是面板里面那簇角落控件）。
 *
 * 展开态下宿主的 Split / Fullscreen / Collapse 搬进了右栏面板内部（实测
 * `分栏@1334 / 全屏@1370 / 收起@1406`，面板左缘 792）。锚在那簇控件左侧会落在面板里、
 * 盖住面板内容；锚在面板左缘则落在**会话头那一行的右端空位**上——正是收起态入口的
 * 同一列（收起态实测 1364，展开态 756），视觉上始终「贴着右侧栏的左边」。
 * @returns 视口坐标下的 top/left；面板不可量时返回 undefined（调用方退回旧锚点）。
 */
function panelEdge(): { top: number, left: number } | undefined {
  // 宿主会为保留的会话留下不可见的副本（rect 全零），所以取**第一个真的量得出来**的，
  // 而不是 querySelector 的第一个。
  const rect = firstVisibleRect('[data-sidebar-right-panel]')
  if (rect === undefined)
    return undefined
  // 与面板自己的角落控件同一行：收起态那簇控件在会话头里，展开态搬进面板头部，
  // 两态的 top 因此一致（实测都是 10）。量不到控件时退回面板顶部内缩。
  const control = firstVisibleRect('[data-sidebar-right-toggle]')
  const top = control !== undefined
    ? Math.max(4, control.top + (control.height - BUTTON_SIZE) / 2)
    : Math.max(4, rect.top + 10)
  return { top, left: rect.left - GAP - BUTTON_SIZE }
}

/**
 * 第一个**真的占版面**的匹配元素的 rect（不可见的保留副本一律跳过）。
 * @param selector - 宿主元素的稳定 data 属性选择器。
 * @returns 可见 rect；一个都没有时 undefined。
 */
function firstVisibleRect(selector: string): DOMRect | undefined {
  for (const element of document.querySelectorAll(selector)) {
    const rect = element.getBoundingClientRect()
    if (rect.width > 0 && rect.height > 0)
      return rect
  }
  return undefined
}

/**
 * 量本按钮应放的 top/left：贴在宿主「右侧栏角落控件」的**左侧空位**上。
 *
 * 三件事都不能靠猜：
 *
 * 1. **锚点要认控件的两种形态**——右侧栏关闭时它带 `data-sidebar-right-expand`，
 *    打开时该属性整个消失、同一座位换成 `data-sidebar-right-toggle`。只认前者会落到
 *    视口兜底坐标（`innerWidth - 44`），而那里正是宿主自己的角落按钮群。展开态改用
 *    {@link panelEdge}（见那里的理由）。
 * 2. **让位不能让一个固定偏移**——宿主的角落控件是肩并肩一簇（实测打开态：
 *    `Split@2094 / Fullscreen@2130 / Collapse@2166`，各 28px、间隔 8px）。只往左挪
 *    `GAP + BUTTON_SIZE` 正好落在**下一个**按钮上（实测精确压住 Fullscreen 28x28px）。
 * 3. **占位与否要真的去问页面**——见 {@link slotOccupied}：页签芯片会把那一排填满，
 *    按角色筛元素是筛不干净的。
 *
 * 因此这里从锚点左侧起逐像素左移，取**最近的一个真的空着**的槽位。走查是**有界**的：
 * 最多 {@link MAX_RETREAT_STEPS} 步（400px）——真实的宿主编簇只有几个 28px 按钮，退过
 * 400px 说明整排都被占着，而每一步都要采样 5 个点做命中测试，不封顶的走查（旧值 400 步）
 * 会把一次 tick 变成上千次命中测试。走查有两条下限：macOS 桌面壳的标题栏左侧是系统窗口
 * 按钮（红绿灯，约 88px），原生控件不会出现在命中测试栈里，所以那条下限必须显式保留；
 * 若下限之上仍无空位，接受与宿主内容重叠——空白会话没有别的底部工作台 opener，宁可叠
 * 内容也不叠系统控件、更不能把唯一入口藏掉。
 * @param expanded - 宿主右侧面板是否展开（展开态锚面板左缘，见 {@link panelEdge}）。
 * @returns 视口坐标下的 top/left。
 */
function measure(expanded: boolean): { top: number, left: number } {
  const anchored = expanded
    ? panelEdge()
    : undefined
  const anchor = document.querySelector('[data-sidebar-right-expand], [data-sidebar-right-toggle]')
  const rect = anchor?.getBoundingClientRect()
  // A collapsed right column can leave the toggle in the DOM with an all-zero
  // rect (the theme hides the panel with display:none). Treat that exactly like
  // a missing anchor: the zero rect would otherwise pin the entry to the
  // top-left 88px macOS traffic-light inset and cover the theme's own button.
  const visible = anchored === undefined && rect !== undefined && rect.width > 0 && rect.height > 0
  // The entry shares the IconButton geometry; a coarse pointer gets the 44px
  // touch target the rest of the plugin uses at that input class.
  const size = window.matchMedia?.('(pointer: coarse)').matches
    ? 44
    : BUTTON_SIZE
  const top = anchored?.top ?? (visible
    ? Math.max(4, rect.top + (rect.height - size) / 2)
    : 8)
  let left = anchored?.left ?? (visible
    ? rect.left - GAP - size
    : window.innerWidth - size - GAP - 8)
  // 复用宿主 preload 的平台属性；原生红绿灯不会出现在 elementsFromPoint 中。
  // 48px 高度 / 88px 左侧留白与宿主 AppFrame / fullscreen dock strip 的几何一致。
  const root = document.documentElement
  const minLeft = root.dataset.platform === 'darwin' && !root.hasAttribute('data-fullscreen') && top < 48
    ? 88
    : 4
  for (let step = 0; step < MAX_RETREAT_STEPS && left >= minLeft; step++) {
    if (slotFree(left, top, size))
      return { top, left }
    left -= STEP_PX
  }
  return {
    top,
    left: Math.max(left, minLeft),
  }
}

/** 这次 DOM 变化是否可能改了备用入口的锚点、让位对象或会话头入口。 */
function mutationTouchesDock(records: MutationRecord[]): boolean {
  for (const record of records) {
    const target = record.target
    if (target instanceof Element) {
      if (target.closest('[data-dsh-dock-fallback]') !== null)
        continue
      if (target.closest(DOCK_WATCH_SELECTOR) !== null)
        return true
      if (target.querySelector(DOCK_WATCH_SELECTOR) !== null)
        return true
    }
    for (const node of [
      ...record.addedNodes,
      ...record.removedNodes,
    ]) {
      if (!(node instanceof Element))
        continue
      if (node.closest('[data-dsh-dock-fallback]') !== null)
        continue
      if (node.matches(DOCK_WATCH_SELECTOR) || node.querySelector(DOCK_WATCH_SELECTOR) !== null)
        return true
    }
  }
  return false
}

/**
 * 备用入口真正画出来之后才订阅右栏展开态并测量。正常会话里外层返回 null，
 * 这里整棵不挂，因此不会起右栏观察，也不会做让位走查。
 */
function DockFallbackEntry({
  store,
  onHeaderEntry,
}: {
  store: SidebarStore
  onHeaderEntry: (present: boolean) => void
}): ReactNode {
  const rightOpen = useRightPanelOpen()
  const [pos, setPos] = useState(() => measure(rightOpen))
  const onRealign = useCallback((): void => {
    if (document.hidden)
      return
    const next = measure(rightOpen)
    setPos(prev => (prev.top === next.top && prev.left === next.left
      ? prev
      : next))
    onHeaderEntry(headerEntryPresent())
  }, [onHeaderEntry, rightOpen])
  useEffect(() => {
    window.addEventListener('resize', onRealign)
    return () => { window.removeEventListener('resize', onRealign) }
  }, [onRealign])
  useEffect(() => {
    onRealign()
    const timer = setInterval(onRealign, REALIGN_MS)
    const observer = typeof MutationObserver === 'undefined'
      ? undefined
      : new MutationObserver((records) => {
          if (document.hidden)
            return
          if (!mutationTouchesDock(records))
            return
          onRealign()
        })
    observer?.observe(document.documentElement, {
      childList: true,
      subtree: true,
      attributes: true,
    })
    const onVisibilityChange = (): void => {
      if (!document.hidden)
        onRealign()
    }
    document.addEventListener('visibilitychange', onVisibilityChange)
    return () => {
      clearInterval(timer)
      observer?.disconnect()
      document.removeEventListener('visibilitychange', onVisibilityChange)
    }
  }, [onRealign])
  return createPortal(
    <span
      className={css.dockFallback}
      data-dsh-dock-fallback
      style={{ top: pos.top, left: pos.left }}
    >
      <BottomDockToggle store={store} />
    </span>,
    document.body,
  )
}

export function DockFallback({ store }: { store: SidebarStore }): ReactNode {
  const snapshot = useSyncExternalStore(
    useCallback((callback: () => void) => store.subscribe(callback), [store]),
    useCallback(() => store.getSnapshot(), [store]),
  )
  const phase = useSessionPhase(snapshot.sessionId)
  const [headerEntry, setHeaderEntry] = useState(headerEntryPresent)
  // 渲染条件（顺序即下面早退的顺序）：相位已读到 blank、会话头那套入口不在场。
  // 右侧面板展开**不再**是渲染条件 —— 它只决定锚点（面板左缘，见 panelEdge）。
  const rendered = phase !== undefined && phase.blank && !headerEntry
  const onResize = useCallback((): void => {
    // 页面不可见时什么都不做：看不到的版面不值得测量，state 也不需要写。
    if (document.hidden)
      return
    // 入口此刻没渲染（非 blank 会话 / 会话头入口在场）时**不量版面**：`measure()` 的
    // 让位走查最多 100 步、每步采 5 个点做命中测试，正常会话里一个看不见的入口不该在
    // 每次 resize 上烧这些测量（长会话里聊天记录是几万个元素，命中测试每次都要
    // 栈上每个元素各算一次 rect）。会话头入口的去留仍要跟着 resize 更新——见下面
    // 常驻监听的注释；入口重新可见时由子组件挂载时现场补测。
    if (!rendered)
      setHeaderEntry(headerEntryPresent())
  }, [rendered])
  // 窗口 resize 常驻（不随渲染门控）：入口没渲染时，「会话头那套入口是否还在场」仍要
  // 跟着尺寸变化更新——否则它被宿主搬走后本入口会一直让位下去。坐标不在这里算：
  // 入口重新可见时由子组件挂载时现场补测。
  useEffect(() => {
    window.addEventListener('resize', onResize)
    return () => { window.removeEventListener('resize', onResize) }
  }, [onResize])
  // 相位判定在组件内部完成：非 blank（或尚未读到）时整个不渲染 ——
  // 会话头里的入口此时是唯一一套。
  if (phase === undefined || !phase.blank)
    return null
  // 兜底：相位说 blank、但会话头的入口确实在 DOM 里 —— 让位，绝不叠出第二套。
  if (headerEntry)
    return null
  // 宿主右侧面板展开时**照常渲染**（#989）：blank 会话不渲染会话头 utilities，本入口
  // 是唯一一个，藏掉等于「先开右栏就再也打不开底部工作台」。展开态改锚面板左缘
  // （{@link panelEdge}），不与面板内容抢位置；正常会话的顶部入口同理（见 sidebar.tsx
  // 的 BottomDockToggle，它在会话头 utilities 里，与旧栏控件分属两列）。
  // portal 到 body：面板宿主（z 20-30）的层叠上下文压不过会话头，按钮会被 titleRow
  // 拦截点击。40 高于 AppFrame(20) 与会话头、低于 DSH 浮层(100+)。
  return <DockFallbackEntry store={store} onHeaderEntry={setHeaderEntry} />
}
