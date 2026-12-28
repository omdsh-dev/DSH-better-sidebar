import type { Root } from 'react-dom/client'
import type { SidebarStore } from '../../src/client/shell/state.ts'
/**
 * 稳态开销门禁（跨模块，v0.25「0.24 之后就会卡」那一类回归的看守）。
 *
 * 背景：v0.25 起原生 tab 一律 `keepMounted`，**每个访问过的 body 都是永久的**，
 * 于是任何「没人看得见却仍在跑」的周期工作都会乘上访问过的页签数并活到整页结束。
 * 单模块用例各自盯着自己的 hook；这里只问一个跨模块的问题：**把真实的壳挂起来、
 * 什么都不给看时，它手里还握着多少会自己跑起来的东西**。
 *
 * 三条断言来自用户确认的门禁口径（定时器 / 强制布局 / 请求计数）：
 *   1. **定时器**：非 blank 会话里挂载壳，**不得**存在 500ms 强制布局表，也
 *      **不得**存在 5s 表（会话根的每 tab 轮询已被收敛成「按会话 + 可见性」）；
 *      页面隐藏时布局相关的表也必须消失。
 *   2. **强制布局**：blank 会话的兜底入口在非 blank 会话里渲染 `null`，它的
 *      重对齐与右栏观察因此不得存在——判据是「没人读布局」：宿主角落控件在场
 *      （`measure()` 能走到让位走查）时，命中测试次数必须为 0。
 *   3. **请求**：底部工作台收起时，壳自己不得发 `session.cwd`（宿主那个解析器
 *      每次未命中要 spawn `git` 并回扫 4 000 条事件）。
 *
 * 最后一节是**定时器清单**：客户端所有 `setInterval(` 站点都是显式登记的，新增
 * 一个未登记的周期任务就会红——这是为「新写的轮询忘了门控」留的绊线。
 */
// @vitest-environment jsdom
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { act } from 'react-dom/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { createBetterSidebarService } from '../../src/client/service.ts'
import { Sidebar } from '../../src/client/shell/sidebar.tsx'
import { createSidebarStore } from '../../src/client/shell/state.ts'
import { setupReactAct } from '../test-utils.ts'

setupReactAct()

// ── 账本：定时器 ────────────────────────────────────────────────────────────
/** 活着的表：id → 延迟与回调。id 是假的，因此用例不用等 500ms，也不会漏表。 */
const intervals = new Map<number, { delay: number, run: () => void }>()
let intervalSeq = 0

/** 活着的表按延迟归类（`live500=1` 这类断言直接读它）。 */
function liveByDelay(): Record<number, number> {
  const out: Record<number, number> = {}
  for (const entry of intervals.values()) out[entry.delay] = (out[entry.delay] ?? 0) + 1
  return out
}

/** 触发所有活着的表（在 act 里调）。 */
function runLiveIntervals(times: number): void {
  for (let i = 0; i < times; i++) {
    for (const entry of [
      ...intervals.values(),
    ]) entry.run()
  }
}

// ── 账本：强制布局与请求 ────────────────────────────────────────────────────
let hitTests = 0
const requests: string[] = []

const cleanups: Array<() => void> = []
const mountedRoots: Array<() => void> = []

/** 宿主角落控件（收起态）：`readRightPanelOpen()` 读它，`measure()` 也锚在它上。 */
function appendHostCorner(): void {
  const expand = document.createElement('button')
  expand.setAttribute('data-sidebar-right-expand', 'true')
  // jsdom 没有布局：控件自己给 rect，`measure()` 的让位走查才会真的走起来。
  expand.getBoundingClientRect = (): DOMRect => ({
    x: 2000,
    y: 10,
    left: 2000,
    top: 10,
    width: 28,
    height: 28,
    right: 2028,
    bottom: 38,
    toJSON: () => ({}),
  }) as DOMRect
  document.body.append(expand)
  cleanups.push(() => { expand.remove() })
}

/** 页面可见性：jsdom 里 `hidden` 与 `visibilityState` 必须一起覆写。 */
function setPageHidden(hidden: boolean): void {
  Object.defineProperty(document, 'hidden', {
    configurable: true,
    get: () => hidden,
  })
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    get: () => (hidden ? 'hidden' : 'visible'),
  })
  document.dispatchEvent(new Event('visibilitychange'))
}

interface MountedShell {
  store: SidebarStore
  unmount: () => void
}

/** 挂真实 `Sidebar` 壳：真实 store + service，最小假 ctx（同 sidebar-crash 的形态）。 */
function mountShell(): MountedShell {
  const container = document.createElement('div')
  document.body.append(container)
  const store = createSidebarStore()
  const service = createBetterSidebarService(store)
  const sessionId = `steady-${intervalSeq}-${Math.random().toString(36).slice(2, 8)}`
  store.setSession(sessionId)
  const localeSnapshot = { active: 'en' }
  // cwd 在场：会话根解析因此不需要向宿主问一次才有答案。
  const sessionsSnapshot = {
    byId: {
      [sessionId]: { cwd: '/tmp' },
    },
  }
  const mounted = {
    getSnapshot: () => sessionId,
    subscribe: () => () => {},
  }
  const ctx = {
    locale: {
      subscribe: () => () => {},
      getSnapshot: () => localeSnapshot,
    },
    sessions: {
      list: {
        subscribe: () => () => {},
        getSnapshot: () => sessionsSnapshot,
      },
    },
    betterSidebar: service,
    get: (name: string) => name === 'betterSidebar'
      ? service
      : name === 'sidebarRight'
        ? { mounted }
        : undefined,
  }
  const root: Root = createRoot(container)
  act(() => { root.render(createElement(Sidebar, { ctx: ctx as never, store })) })
  let unmounted = false
  const unmount = (): void => {
    if (unmounted)
      return
    unmounted = true
    act(() => { root.unmount() })
    container.remove()
  }
  mountedRoots.push(unmount)
  return { store, unmount }
}

afterEach(() => {
  for (const unmount of mountedRoots.splice(0).reverse()) unmount()
  for (const run of cleanups.splice(0).reverse()) run()
  intervals.clear()
  requests.length = 0
  hitTests = 0
  document.body.innerHTML = ''
  localStorage.clear()
  vi.unstubAllGlobals()
})

/** 装上三本账：定时器 / 命中测试 / 请求。 */
function installLedgers(): void {
  vi.stubGlobal('setInterval', ((handler: () => void, delay?: number) => {
    const id = ++intervalSeq
    intervals.set(id, { delay: Number(delay) || 0, run: handler })
    return id as never
  }) as never)
  vi.stubGlobal('clearInterval', ((id: number) => { intervals.delete(id) }) as never)
  // jsdom 没有命中测试：给一个空栈（= 槽位空着，让位走查立刻收手）。
  ;(document as unknown as { elementsFromPoint: () => Element[] }).elementsFromPoint = () => {
    hitTests += 1
    return []
  }
  vi.stubGlobal('fetch', ((input: unknown) => {
    const url = String(typeof input === 'string'
      ? input
      : input instanceof URL
        ? input.href
        : (input as { url?: string })?.url ?? input)
    requests.push(url)
    const value = url.includes('session.phase')
      ? { blank: false } // 会话有内容：兜底入口整条不渲染
      : {
          sessionId: 's',
          cwd: '/tmp',
          root: '/tmp',
          parent: null,
        }
    return Promise.resolve({
      ok: true,
      json: () => Promise.resolve({ ok: true, value }),
    })
  }) as never)
}

/** 让已 resolve 的相位/请求走完一轮微任务。 */
async function flush(): Promise<void> {
  await act(async () => { await Promise.resolve() })
}

describe('steady state: the shell holds no work for things nobody can see', () => {
  it('keeps no 500ms layout table, no session-root poller, and reads no layout', async () => {
    installLedgers()
    appendHostCorner()
    const { unmount } = mountShell()
    await flush()

    const live = liveByDelay()
    expect(live[500] ?? 0, 'idle pages must not keep a 500ms layout poller').toBe(0)
    expect(live[2500] ?? 0, 'a non-blank session must not keep the right-panel fallback armed').toBe(0)
    expect(live[5000] ?? 0, 'the collapsed workbench must not hold a session-root poller').toBe(0)
    expect(
      requests.filter(url => url.includes('session.cwd')),
      'nothing visible ⇒ no host cwd resolution (each miss spawns git)',
    ).toHaveLength(0)

    const hitsBefore = hitTests
    act(() => { runLiveIntervals(4) })
    expect(
      hitTests - hitsBefore,
      'the blank-session fallback renders null here, so its realign walk must not run',
    ).toBe(0)

    unmount()
    expect(intervals.size, 'unmounting the shell must stop every timer it owns').toBe(0)
  })

  it('holds no 500ms table at all while the page is hidden', async () => {
    installLedgers()
    appendHostCorner()
    const { unmount } = mountShell()
    await flush()
    expect(liveByDelay()[500] ?? 0).toBe(0)

    act(() => { setPageHidden(true) })
    expect(liveByDelay()[500] ?? 0, 'a hidden page must not keep a layout poller armed').toBe(0)
    expect(liveByDelay()[2500] ?? 0, 'a hidden page must not keep the fallback armed').toBe(0)

    act(() => { setPageHidden(false) })
    expect(liveByDelay()[500] ?? 0, 'becoming visible again must not restore a 500ms layout poller').toBe(0)
    unmount()
  })

  it('re-arms no layout poller when a non-blank page becomes visible again', async () => {
    installLedgers()
    appendHostCorner()
    const { unmount } = mountShell()
    await flush()
    act(() => { setPageHidden(true) })
    expect(liveByDelay()[500] ?? 0).toBe(0)
    act(() => { setPageHidden(false) })
    expect(liveByDelay()[500] ?? 0, 'becoming visible again must not arm a 500ms layout poller').toBe(0)
    expect(liveByDelay()[2500] ?? 0, 'a non-blank session still must not arm the fallback').toBe(0)
    expect(liveByDelay()[5000] ?? 0, 'and nothing else').toBe(0)
    unmount()
  })
})

// ── 定时器清单（静态绊线） ──────────────────────────────────────────────────
/**
 * 客户端每一个 `setInterval(` 站点都必须在这里登记，并写明「它什么时候停」。
 * 新增周期任务而不更新本清单 → 红；登记了门控词却从代码里删掉门控 → 也红。
 */
const TIMER_LEDGER: Array<{ file: string, gate: string, why: string }> = [
  {
    file: 'shell/use-session-root.ts',
    gate: 'visible',
    why: '按会话引用计数的 5s 轮询：只在 ≥1 个可见订阅者时存在，document.hidden 停表',
  },
  {
    file: 'shell/right-panel-open.ts',
    gate: 'visibilitychange',
    why: '宿主右侧面板展开态：全模块一条低频兜底表，隐藏即 clearInterval',
  },
  {
    file: 'shell/use-center-column.ts',
    gate: 'retry',
    why: '中心列定位兜底：仅在「一列都没有」时 armed，命中即停（观察者仍是恢复路径）',
  },
  {
    file: 'shell/dock-fallback.tsx',
    gate: 'document.hidden',
    why: '空白会话兜底入口的重对齐：只在入口真的渲染时建低频兜底表',
  },
  {
    file: 'ui/git-status.ts',
    gate: 'visible',
    why: 'git 状态：30s 基线 + 退档，仅有可见的 poll:true 消费者时持有表',
  },
  {
    file: 'tasks/jobs-drawer.tsx',
    gate: 'visible',
    why: '任务耗时文本：抽成自持 state 的 memo 组件，仅在抽屉可见时走秒',
  },
  {
    file: 'shell/use-polling.ts',
    gate: 'enabled',
    why: '全插件唯一的轮询引擎：每个调用点都以 enabled 表达可见性',
  },
  {
    file: 'shell/use-host-feeds.ts',
    gate: 'stopHeartbeat',
    why: 'agent-opens 心跳：每次连接 onopen 建表，onclose / effect cleanup 停表（断线 2s 起指数退避重连）',
  },
]

/**
 * `src/client` 下的 .ts/.tsx（默认跳过惰性 chunk 目录：轮询面不在那里；跳过
 * `*.generated.ts`：构建产出的资产（如内联的 mermaid UMD）不是手写源码）。
 */
function clientSources(dir: string, out: string[] = [], includeChunks = false): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) {
      if (entry.name === 'chunks' && !includeChunks)
        continue
      clientSources(path, out, includeChunks)
    }
    else if (/\.tsx?$/.test(entry.name) && !entry.name.endsWith('.generated.ts')) {
      out.push(path)
    }
  }
  return out
}

describe('steady state: the recurring-timer inventory is explicit', () => {
  // vitest 的 jsdom 环境里 `import.meta.url` 不是 file: URL，用 cwd（仓库根）拼。
  const root = join(process.cwd(), 'src/client')

  it('every setInterval site is declared with the condition that stops it', () => {
    const sites = clientSources(root)
      .filter(path => readFileSync(path, 'utf8').includes('setInterval('))
      // 清单里的键一律用 POSIX 分隔的包内相对路径：`slice(root.length)` 在
      // Windows 上会留下前导反斜杠（`\jobs-drawer.tsx`）而两边永不相等。
      .map(path => relative(root, path).split(sep).join('/'))
      .sort()
    expect(
      sites,
      'a new recurring timer must be declared in TIMER_LEDGER with the condition that stops it',
    ).toEqual([...TIMER_LEDGER].map(entry => entry.file).sort())
  })

  it('every declared site still carries its gate token (the ledger cannot rot)', () => {
    for (const entry of TIMER_LEDGER) {
      const source = readFileSync(join(root, entry.file), 'utf8')
      expect(
        source.includes(entry.gate),
        `${entry.file} is declared as gated by "${entry.gate}" (${entry.why}) but no longer mentions it`,
      ).toBe(true)
    }
  })
})

// ── rAF 清单（静态绊线：#1355） ─────────────────────────────────────────────
/**
 * 客户端每一个 `requestAnimationFrame(` 站点都要在这里登记，并写明它属于哪一类：
 *   - `one-shot`：一次性请求（拖拽合帧、布局后补一次测量），跑完即止；
 *   - `bounded`：有界动画（tween / glide），自带终点，代价随时长封顶；
 *   - `resident`：常驻循环——**必须**经 `createFrameLoop`（60/s 预算 + 隐藏停跑），
 *     因此它不会以裸 rAF 站点的形态出现，而是在下面的常驻清单里登记归属。
 *
 * 理由见 #1355：自调度的 rAF 循环按面板刷新率跑，300 Hz 屏上就是每秒 300 次；一次性
 * 请求与有界动画各有自己的契约（延迟 / 平滑），只有常驻循环的代价必须与面板解耦。
 * 新增站点而不更新清单 → 红；把常驻循环改回裸 rAF → 红（站点数先变，归属清单再兜底）。
 * 守卫自身（`frame-loop.ts`）持有 rAF 链，不是「消费方」，故不参与本清单。
 */
const FRAME_SITE_LEDGER: Array<{
  file: string
  sites: number
  kind: 'one-shot' | 'bounded' | 'resident'
  why: string
}> = [
  {
    file: 'shell/sidebar.tsx',
    sites: 2,
    kind: 'one-shot',
    why: 'visualViewport 尺寸合帧 + 拖拽高度合帧，都是一帧内只跑一次的合帧器',
  },
  {
    file: 'editor/text-editor.tsx',
    sites: 7,
    kind: 'one-shot',
    why: '滚动位置还原标志、行跳转后的二次 measure 与按钮触发的定位：每次导航各跑一次',
  },
  {
    file: 'tasks/tasks-graph.tsx',
    sites: 2,
    kind: 'bounded',
    why: 'fit glide：progress < 1 才续帧，跑满即停',
  },
  {
    file: 'tasks/tasks-layout-tween.ts',
    sites: 2,
    kind: 'bounded',
    why: '任务卡布局 tween：同上，进度到 1 即停',
  },
  {
    file: 'shell/breakpoints.ts',
    sites: 1,
    kind: 'one-shot',
    why: 'resize 合帧：frame === null 时才登记，回调里清空',
  },
  {
    file: 'shell/frame-batcher.ts',
    sites: 1,
    kind: 'one-shot',
    why: '指针合帧器：每串事件一帧，flushNow / dispose 取消',
  },
  {
    file: 'index.tsx',
    sites: 2,
    kind: 'one-shot',
    why: '宿主几何探针：宿主还没渲染时下一帧再看（有界重试），判定一次就结束；探针之后常驻的降级同步循环走 createFrameLoop',
  },
  {
    file: 'shell/use-center-column.ts',
    sites: 1,
    kind: 'one-shot',
    why: 'MutationObserver 合帧：locateFrame 非空即跳过',
  },
  {
    file: 'builtins/image-preview.tsx',
    sites: 2,
    kind: 'bounded',
    why: '图片测距拖拽边缘自动滚动：松手、移出边缘带、触及 overscroll 或卸载/关闭工具即停',
  },
  {
    file: 'ui/use-scroll-load.ts',
    sites: 1,
    kind: 'one-shot',
    why: '布局后补一次可见性复查，卸载时取消',
  },
]

/** 常驻循环的归属：这里的自调度循环必须经 `createFrameLoop`，不得裸写 rAF。 */
const RESIDENT_LOOP_LEDGER: Array<{ file: string, why: string }> = [
  {
    file: 'index.tsx',
    why: '宿主角落降级同步：每趟都读布局（getBoundingClientRect + 祖先 zoom 计算样式走查），跑在 createFrameLoop 的 60/s 预算里',
  },
]

describe('steady state: every frame request is classified', () => {
  const root = join(process.cwd(), 'src/client')
  const guard = 'frame-loop.ts'
  const posix = (path: string): string => relative(root, path).split(sep).join('/')
  /** 每个文件的裸 rAF 站点数（守卫自身除外）。 */
  const sites = (): Record<string, number> => {
    const found: Record<string, number> = {}
    for (const path of clientSources(root, [], true)) {
      if (posix(path).endsWith(guard))
        continue
      const count = readFileSync(path, 'utf8').split('requestAnimationFrame(').length - 1
      if (count > 0)
        found[posix(path)] = count
    }
    return found
  }

  it('every requestAnimationFrame site is declared with its kind', () => {
    const declared: Record<string, number> = {}
    for (const entry of FRAME_SITE_LEDGER) declared[entry.file] = entry.sites
    expect(
      sites(),
      'a new frame request must be declared in FRAME_SITE_LEDGER with its kind (one-shot / bounded / resident)',
    ).toEqual(declared)
  })

  it('the ledger stays honest: a resident loop goes through the guard, and nothing else does', () => {
    const guarded = clientSources(root, [], true)
      .filter(path => !posix(path).endsWith(guard))
      .filter(path => readFileSync(path, 'utf8').includes('createFrameLoop('))
      .map(posix)
      .sort()
    expect(
      guarded,
      'a resident frame loop must be declared in RESIDENT_LOOP_LEDGER and run behind createFrameLoop',
    ).toEqual(RESIDENT_LOOP_LEDGER.map(entry => entry.file).sort())
    for (const entry of RESIDENT_LOOP_LEDGER) {
      expect(readFileSync(join(root, entry.file), 'utf8'), entry.why).toContain('createFrameLoop(')
    }
  })
})
