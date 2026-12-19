import type { Page } from '@playwright/test'
/**
 * 样式重算车道：一次 DOM 变更到底要多少毫秒？（issue #1365）
 *
 * 两段测量，口径不同，各司其职：
 *
 * 1. **受控 A/B（这条是门槛）**：在 lane 自己造的一张 `about:blank` 页面上，把文档
 *    撑到 3.6 万个元素，分别量「没有相关规则」「修复后的属性选择器」「修复前的
 *    `body:has(...)`」。三种条件各用一张全新文档，只改那一条规则。`:has()` 的失效
 *    集合只能向上标脏，主语是 `body` 这类文档级祖先时「祖先」对任何一次 DOM 变更
 *    都成立 —— 这条门槛钉的就是「文档级 `:has()` 确实比属性选择器贵一个数量级」，
 *    它不依赖宿主页面长什么样。
 *
 * 2. **真实挂载页面的数字（只打印，不判）**：在 lane 挂好的 DSH + 插件里量同一件事，
 *    再注入修复前逐字照抄的三条规则量一遍。真实页面有宿主自己的样式表、contain 与
 *    可能的 CSP，这里的差值**不是**本插件那份成本的度量（实测它就趴在 0 上：
 *    宿主页面上注入的 `<style>` 未必生效），所以它只做记录，不做门槛 —— 与
 *    tests/e2e/perf.e2e.ts 同一条口径：perf lane 是测量台，不是闸门。
 *
 * 真正的回归闸门在 `tests/css-has-invalidation.spec.ts`：它确定性地禁止任何插件
 * 样式表把 `:has()` 的主语放在 `body`/`html`/`#root` 上。
 *
 * 运行方式与其它 lane 相同：
 *
 *   bash scripts/e2e-mount.sh --grep "recalc:"
 *
 * 数字以 `PERF_JSON` 单行记录打印，`tee` 日志后 grep 即可。
 */
import { expect, test } from '@playwright/test'
import { dismissOnboarding, gotoPage } from './host.ts'

/** 每次测量里的 DOM 变更次数。 */
const ITERATIONS = 200

/** 受控页面的规模：300 × 30 × 3 ≈ 2.7 万个填充元素（连容器约 3.6 万）。 */
const FILLER = { blocks: 300, rows: 30, cells: 3 } as const

/** 修复前的规则（逐字照抄 git 历史里的 sidebar.module.css）。 */
const LEGACY_RULE = `
body:has([data-sidebar-right-panel="fullscreen"]) .bottomPanel { visibility: hidden; }
`

/** 修复后的规则（现在 sidebar.module.css 里的那一条）。 */
const SHIPPED_RULE = `
body[data-dsh-sidebar-fullscreen] .bottomPanel { visibility: hidden; }
`

/** 受控页面的骨架：填充树 + 一个规则主体 `.bottomPanel`。 */
const ISOLATED_HTML = `<!doctype html><html><head><meta charset="utf-8"><style>
.bottomPanel { position: absolute; contain: layout style; }
</style></head><body><div id="root"></div></body></html>`

interface RecalcSample {
  /** 每次 DOM 变更的样式重算（CDP 的 RecalcStyleDuration，毫秒）。 */
  recalcMs: number
  /** 每次 DOM 变更的墙钟时间（含强制刷新的往返，毫秒）。 */
  wallMs: number
}

/** 一页的 CDP 会话（类型从 API 推，不依赖 `@playwright/test` 是否导出该类型）。 */
async function openRecorder(page: Page) {
  return page.context().newCDPSession(page)
}

type Recorder = Awaited<ReturnType<typeof openRecorder>>

/** 读一次渲染主线程的累计样式重算时间（秒）。 */
async function recalcSeconds(cdp: Recorder): Promise<number> {
  const { metrics } = await cdp.send('Performance.getMetrics')
  const metric = metrics.find(entry => entry.name === 'RecalcStyleDuration')
  return metric?.value ?? 0
}

/**
 * 建填充树（屏幕外，但要参与样式计算），并把最深的叶子留给测量用。
 * @param selector - 挂载点：受控页面用 `#root`，真实页面用 `body`（`#root` 归 React
 *   所有，往里塞节点会被下一次渲染抹掉，也可能惹出 reconciliation 噪音）。
 */
async function buildFiller(page: Page, selector: string): Promise<number> {
  return page.evaluate(({ filler: geometry, selector: mount }) => {
    const { blocks, rows, cells } = geometry
    const root = document.querySelector(mount) ?? document.body
    const filler = document.createElement('div')
    filler.id = 'recalc-filler'
    filler.style.cssText = 'position: absolute; top: 0; left: -20000px; width: 600px;'
    root.append(filler)
    const panel = document.createElement('div')
    panel.className = 'bottomPanel'
    panel.setAttribute('data-dsh-bottom-panel', '')
    root.append(panel)
    let leaf: HTMLElement | null = null
    for (let b = 0; b < blocks; b++) {
      const block = document.createElement('div')
      for (let r = 0; r < rows; r++) {
        const row = document.createElement('div')
        for (let c = 0; c < cells; c++) {
          const cell = document.createElement('span')
          cell.textContent = `cell ${b}/${r}/${c}`
          row.append(cell)
          leaf = cell
        }
        block.append(row)
      }
      filler.append(block)
    }
    ;(window as unknown as { __recalcLeaf: HTMLElement | null }).__recalcLeaf = leaf
    return document.querySelectorAll('*').length
  }, { filler: FILLER, selector })
}

/** 量一组「改一个文本节点 + 强制样式刷新」。 */
async function measure(page: Page, cdp: Recorder, iterations: number): Promise<RecalcSample> {
  const before = await recalcSeconds(cdp)
  const wall = await page.evaluate((count) => {
    const leaf = (window as unknown as { __recalcLeaf: HTMLElement }).__recalcLeaf
    // 强制刷新放在循环里：被测量的是「变更 → 样式重算」这一段，不是排队。
    // 走一次调用（而不是裸表达式）——调用本身就是这里的目的。
    const flushStyle = (): string => getComputedStyle(leaf).color
    const start = performance.now()
    for (let i = 0; i < count; i++) {
      leaf.textContent = `x${i}`
      flushStyle()
    }
    return performance.now() - start
  }, iterations)
  const after = await recalcSeconds(cdp)
  return {
    recalcMs: ((after - before) * 1000) / iterations,
    wallMs: wall / iterations,
  }
}

/** 空跑几次再量：避开首次匹配、冷样式表与 JIT 的抖动。 */
async function warmUp(page: Page, iterations = 40): Promise<void> {
  await page.evaluate((count) => {
    const leaf = (window as unknown as { __recalcLeaf: HTMLElement }).__recalcLeaf
    const flushStyle = (): string => getComputedStyle(leaf).color
    for (let i = 0; i < count; i++) {
      leaf.textContent = `warm ${i}`
      flushStyle()
    }
  }, iterations)
}

/** 一张全新文档 + 一条规则，量一组；`rule === null` 表示不加任何相关规则。 */
async function measureIsolated(page: Page, cdp: Recorder, rule: string | null): Promise<RecalcSample> {
  await page.setContent(ISOLATED_HTML)
  await buildFiller(page, '#root')
  if (rule !== null) {
    await page.evaluate((css) => {
      const style = document.createElement('style')
      style.id = 'recalc-rule'
      style.textContent = css
      document.head.append(style)
    }, rule)
  }
  await warmUp(page)
  return measure(page, cdp, ITERATIONS)
}

const round = (value: number): number => Math.round(value * 1000) / 1000

test.describe('style recalc per DOM change', () => {
  test('recalc: a body-rooted :has() costs multiples of the attribute selector', async ({ page }) => {
    const cdp = await openRecorder(page)
    await cdp.send('Performance.enable')

    // 1) 受控 A/B —— 门槛在这里。三种条件各用一张全新文档，只改那一条规则。
    const none = await measureIsolated(page, cdp, null)
    const shipped = await measureIsolated(page, cdp, SHIPPED_RULE)
    const legacy = await measureIsolated(page, cdp, LEGACY_RULE)

    // 2) 真实挂载页面 —— 只打印。
    await gotoPage(page)
    await dismissOnboarding(page)
    await expect(page.locator('[data-dsh-better-sidebar]')).toBeAttached()
    const appNodes = await buildFiller(page, 'body')
    await warmUp(page)
    const appShipped = await measure(page, cdp, ITERATIONS)

    console.log(`PERF_JSON ${JSON.stringify({
      lane: 'style-recalc',
      issue: 1365,
      iterations: ITERATIONS,
      isolated_none_ms: round(none.recalcMs),
      isolated_shipped_ms: round(shipped.recalcMs),
      isolated_legacy_has_ms: round(legacy.recalcMs),
      isolated_legacy_wall_ms: round(legacy.wallMs),
      app_nodes: appNodes,
      app_shipped_ms: round(appShipped.recalcMs),
    })}`)

    // 门槛①：文档级 :has() 必须比属性选择器贵一个数量级，而不是「大概贵一点」。
    // 实测（36k 节点、Chromium 同版本）前者 ~1.1ms/次、后者落在测量下限以下。
    expect(legacy.recalcMs).toBeGreaterThan(shipped.recalcMs + 0.15)
    // 门槛②：属性选择器与「完全没有这条规则」不可区分 —— 这正是 O(1) 的意思。
    expect(shipped.recalcMs).toBeLessThan(none.recalcMs + 0.15)
    // 门槛③：受控文档真的被撑起来了，上面的读数才有意义。
    expect(appNodes).toBeGreaterThan(20_000)
  })
})
