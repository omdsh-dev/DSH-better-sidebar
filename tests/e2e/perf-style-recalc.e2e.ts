/**
 * 样式重算车道：一次 DOM 变更到底要多少毫秒？（issue #1365）
 *
 * 这不是一条功能门禁，而是一条**可复现的测量**：把真实挂载的插件的样式表放进
 * 一个长会话量级的文档里，量「改一个文本节点 + 强制样式刷新」的样式重算成本。
 * 数字以 `PERF_JSON` 单行记录打印，运行方式与其它 lane 相同：
 *
 *   bash scripts/e2e-mount.sh --grep "recalc:"
 *
 * 为什么要有它：`:has()` 的失效集合只能向上标脏，主语是 `body` 这类文档级祖先
 * 时，「祖先」对**任何**一次 DOM 变更都成立 —— 流式输出的每一帧都要重新求值那条
 * 规则并把它的后代重新匹配一遍。issue #1365 的实测是同一页面里
 * 「完整样式 40-51ms / 删掉 `:has()` 规则 1.6-4.2ms」。
 *
 * 同一页面里的 A/B（而不是两次构建）：先把当前构建（已修）量一遍，再注入**修复前
 * 逐字照抄的三条 `:has()` 规则**量一遍，最后撤掉注入再量一遍。变量只有一个，
 * 就是那三条规则；这也是 issue 作者当时的对照方法。
 *
 * 文档规模是**撑出来的**：全新挂载的页面只有几千个节点，O(文档大小) 的那一项
 * 在这么小的树上量不出差别（而它正是「会话越长越严重」的原因）。填充节点挂在
 * `<body>` 下、屏幕外，真实样式表一条不少，只是把文档撑到长会话的量级。
 */
import { test, expect, type Page } from '@playwright/test'
import { dismissOnboarding, gotoPage } from './host'

/** 每次测量里的 DOM 变更次数（够稳，又不至于让一条用例跑很久）。 */
const ITERATIONS = 200

/** 填充文档的规模：300 × 30 × 3 ≈ 2.7 万个元素。 */
const FILLER = { blocks: 300, rows: 30, cells: 3 } as const

/**
 * 修复前逐字照抄的三条规则（见 git 历史里的 sidebar.module.css /
 * tasks-graph.module.css）。注入它们就等于把页面还原成「改之前」。
 */
const LEGACY_RULES = `
body:has([data-sidebar-right-panel="fullscreen"]) .bottomPanel {
  transform: translateY(102%);
  visibility: hidden;
}

.explorerRowRevealed:has(+ .explorerRowRevealed) {
  border-bottom-left-radius: 0;
  border-bottom-right-radius: 0;
}

.jobsRow:has(.jobsKill[data-armed='true']) .jobsMeta { display: none; }
`

interface RecalcSample {
  /** 每次 DOM 变更的样式重算（CDP 的 RecalcStyleDuration，毫秒）。 */
  recalcMs: number
  /** 每次 DOM 变更的墙钟时间（含强制刷新的往返，毫秒）。 */
  wallMs: number
}

/** 把文档撑到长会话的量级，返回元素总数。 */
async function growDocument(page: Page): Promise<number> {
  return page.evaluate(({ blocks, rows, cells }) => {
    const filler = document.createElement('div')
    filler.id = 'recalc-filler'
    // 屏幕外：布局仍然要算（这本来就是被测量的那条路径），但不会干扰视觉断言。
    filler.style.cssText = 'position: absolute; top: 0; left: -20000px; width: 600px;'
    document.body.append(filler)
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
  }, FILLER)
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

/** 注入 / 撤销修复前的规则（注入后先空跑几次，避开首次匹配的抖动）。 */
async function setLegacyRules(page: Page, enabled: boolean): Promise<void> {
  await page.evaluate(({ rules, on }) => {
    document.getElementById('legacy-has-rules')?.remove()
    if (!on) return
    const style = document.createElement('style')
    style.id = 'legacy-has-rules'
    style.textContent = rules
    document.head.append(style)
  }, { rules: LEGACY_RULES, on: enabled })
  await page.evaluate((count) => {
    const leaf = (window as unknown as { __recalcLeaf: HTMLElement }).__recalcLeaf
    const flushStyle = (): string => getComputedStyle(leaf).color
    for (let i = 0; i < count; i++) {
      leaf.textContent = `warm ${i}`
      flushStyle()
    }
  }, 40)
}

test.describe('style recalc per DOM change', () => {
  test('recalc: body-rooted :has() costs multiples of the shipped ruleset', async ({ page }) => {
    await gotoPage(page)
    await dismissOnboarding(page)
    await expect(page.locator('[data-dsh-better-sidebar]')).toBeAttached()

    const nodes = await growDocument(page)
    // 撑起来的文档必须真的比挂载时大一个量级，否则这条测量不成立。
    expect(nodes).toBeGreaterThan(20_000)

    const cdp = await openRecorder(page)
    await cdp.send('Performance.enable')

    const shipped = await measure(page, cdp, ITERATIONS)
    await setLegacyRules(page, true)
    const legacy = await measure(page, cdp, ITERATIONS)
    await setLegacyRules(page, false)
    const shippedAgain = await measure(page, cdp, ITERATIONS)

    const round = (value: number): number => Math.round(value * 1000) / 1000
    // 单行记录，shell 侧 `tee` 日志后 grep 即可。
    console.log(`PERF_JSON ${JSON.stringify({
      lane: 'style-recalc',
      issue: 1365,
      nodes,
      iterations: ITERATIONS,
      shipped_ms: round(shipped.recalcMs),
      shipped_wall_ms: round(shipped.wallMs),
      legacy_has_ms: round(legacy.recalcMs),
      legacy_has_wall_ms: round(legacy.wallMs),
      shipped_again_ms: round(shippedAgain.recalcMs),
    })}`)

    // 撤掉注入后必须回到原值：两条 shipped 读数互相印证，排除「设备在漂」。
    expect(shippedAgain.recalcMs).toBeLessThan(shipped.recalcMs * 3 + 0.5)
    // 这条用绝对差判：宿主的样式表里还有它自己的 `:has()`，基线不是 0，而被
    // 测量的是「多一条文档级 :has()」的增量。实测（36k 节点、Chromium 同版本）
    // 一条这样的规则约 +1.1ms/次；门槛取 0.15ms，给快机器留足余量（仍有 7 倍）。
    const baseline = Math.min(shipped.recalcMs, shippedAgain.recalcMs)
    expect(
      legacy.recalcMs - baseline,
      `injected body:has() must cost more than the shipped ruleset (shipped ${baseline}ms vs legacy ${legacy.recalcMs}ms)`,
    ).toBeGreaterThan(0.15)
  })
})
