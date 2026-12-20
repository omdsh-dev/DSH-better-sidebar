import type { Page } from '@playwright/test'
/**
 * 「换掉 `:has()` 之后视觉没变」的对照（issue #1365）。
 *
 * 三处替换都是「同一个判断从选择器搬到渲染时已知的状态」：只要旧选择器与新选择器
 * 在**同一份标记、同一组声明**下算出同样的 computed style，视觉就没有变。这条 lane
 * 把两套规则分别渲染一次再逐属性比对 —— Chromium 支持 `:has()`，所以旧的写法可以
 * 原样跑起来，对照是真的 A/B，不是「看起来一样」。
 *
 * 只比对**被改动的那几条规则贡献的属性**（全屏收起的 transform/pointer-events/
 * visibility、终止确认态的 display/position/width、相邻高亮行的四个圆角），
 * 面板宽度、行高这类与本次改动无关的值不参与。
 *
 * 运行方式与其它 lane 相同：`bash scripts/e2e-mount.sh --grep "parity:"`。
 */
import { expect, test } from '@playwright/test'

/** 一份自足的页面：基础样式 + 变体规则 + 标记。 */
function scene(rules: string, markup: string): string {
  return `<!doctype html><html><head><meta charset="utf-8"><style>
  .bottomPanel { width: 240px; height: 40px; }
  .explorerRow { border-radius: 4px; height: 22px; }
  .jobsKillSlot { position: relative; display: block; width: 28px; }
  .jobsKill { position: absolute; top: 0; right: 0; }
  .jobsMeta { display: inline; }
${rules}
</style></head><body>${markup}</body></html>`
}

interface Probe {
  /** 选择器（场景内唯一）。 */
  selector: string
  /** 要比对的 CSS 属性名（kebab-case，`getPropertyValue` 的写法）。 */
  props: string[]
}

/** 读一组探针的 computed style。 */
async function readProbes(page: Page, probes: Probe[]): Promise<Record<string, Record<string, string>>> {
  return page.evaluate((list) => {
    const out: Record<string, Record<string, string>> = {}
    for (const probe of list) {
      const element = document.querySelector(probe.selector)
      if (element === null)
        throw new Error(`scene is missing ${probe.selector}`)
      const computed = getComputedStyle(element)
      out[probe.selector] = Object.fromEntries(
        probe.props.map(prop => [
          prop,
          computed.getPropertyValue(prop),
        ]),
      )
    }
    return out
  }, probes)
}

/**
 * 同一组探针在「旧规则 + 旧标记」与「新规则 + 新标记」下必须算出同样的值。
 * @param oldHtml - 用旧选择器驱动的页面。
 * @param newHtml - 用新选择器驱动的页面。
 * @param probes - 要比对的元素与属性。
 * @param afterLoad - 新页面装载后要执行的准备（例如把状态写到元素上）。
 */
async function expectSameComputed(
  page: Page,
  oldHtml: string,
  newHtml: string,
  probes: Probe[],
  afterLoad?: string,
): Promise<void> {
  await page.setContent(oldHtml)
  const before = await readProbes(page, probes)
  await page.setContent(newHtml)
  if (afterLoad !== undefined)
    await page.evaluate(afterLoad)
  const after = await readProbes(page, probes)
  expect(after).toEqual(before)
}

test.describe('parity: dropped :has() rules vs their replacements', () => {
  test('parity: the fullscreen-collapse rule', async ({ page }) => {
    const props = ['transform', 'pointer-events', 'visibility']
    const probes: Probe[] = [
      { selector: '.bottomPanel', props },
    ]
    const panel = '<div data-sidebar-right-panel="MODE"></div><div class="bottomPanel">workbench</div>'
    const oldRules = 'body:has([data-sidebar-right-panel="fullscreen"]) .bottomPanel { transform: translateY(102%); pointer-events: none; visibility: hidden; }'
    const newRules = 'body[data-dsh-sidebar-fullscreen] .bottomPanel { transform: translateY(102%); pointer-events: none; visibility: hidden; }'

    // 全屏态：旧规则认宿主属性，新规则认 Shell 写到 body 上的标签。
    await expectSameComputed(
      page,
      scene(oldRules, panel.replace('MODE', 'fullscreen')),
      scene(newRules, panel.replace('MODE', 'push')),
      probes,
      'document.body.setAttribute(\'data-dsh-sidebar-fullscreen\', \'\')',
    )
    // 非全屏态：两边都必须**不**收起（标签缺席 = 规则不匹配）。
    await expectSameComputed(
      page,
      scene(oldRules, panel.replace('MODE', 'push')),
      scene(newRules, panel.replace('MODE', 'push')),
      probes,
    )
  })

  test('parity: the jobs kill-confirmation rules', async ({ page }) => {
    const probes: Probe[] = [
      {
        selector: '.jobsKillSlot',
        props: ['display', 'align-items', 'width'],
      },
      {
        selector: '.jobsKill',
        props: ['position'],
      },
      {
        selector: '.jobsMeta',
        props: ['display'],
      },
    ]
    const oldRules = `
.jobsRow:has(.jobsKill[data-armed='true']) .jobsKillSlot { display: flex; align-items: center; width: auto; }
.jobsRow:has(.jobsKill[data-armed='true']) .jobsKill { position: static; }
.jobsRow:has(.jobsKill[data-armed='true']) .jobsMeta { display: none; }
`
    const newRules = `
.jobsRow[data-armed='true'] .jobsKillSlot { display: flex; align-items: center; width: auto; }
.jobsRow[data-armed='true'] .jobsKill { position: static; }
.jobsRow[data-armed='true'] .jobsMeta { display: none; }
`
    const row = (rowArmed: string, chipArmed: string): string =>
      `<div class="jobsRow" data-armed="${rowArmed}"><span class="jobsKillSlot"><button class="jobsKill" data-armed="${chipArmed}">kill</button></span><span class="jobsMeta">meta</span></div>`

    // armed：旧规则的「按钮 armed」与新规则的「行 armed」必须等价。
    await expectSameComputed(page, scene(oldRules, row('false', 'true')), scene(newRules, row('true', 'false')), probes)
    // 未 armed：两边都不该展开确认态。
    await expectSameComputed(page, scene(oldRules, row('false', 'false')), scene(newRules, row('false', 'false')), probes)
  })

  test('parity: the revealed-row merge', async ({ page }) => {
    const props = [
      'border-top-left-radius',
      'border-top-right-radius',
      'border-bottom-left-radius',
      'border-bottom-right-radius',
    ]
    const probes: Probe[] = [
      { selector: '#a', props },
      { selector: '#b', props },
      { selector: '#c', props },
    ]
    const oldRules = `
.explorerRowRevealed { background: rgb(0, 0, 255); }
.explorerRowRevealed + .explorerRowRevealed { border-top-left-radius: 0; border-top-right-radius: 0; }
.explorerRowRevealed:has(+ .explorerRowRevealed) { border-bottom-left-radius: 0; border-bottom-right-radius: 0; }
`
    // 新形态：`+` 那一半不变；「后面还有个高亮的」由渲染时的类表达 —— 三条都被
    // 高亮，前两条后面还有高亮行，最后一条没有（与 FileTree 的 nextIsRevealed 一致）。
    const newRules = `
.explorerRowRevealed { background: rgb(0, 0, 255); }
.explorerRowRevealed + .explorerRowRevealed { border-top-left-radius: 0; border-top-right-radius: 0; }
.explorerRowRevealedNext { border-bottom-left-radius: 0; border-bottom-right-radius: 0; }
`
    const row = (id: string, className: string): string =>
      `<div id="${id}" class="explorerRow ${className}">row</div>`
    const oldMarkup = row('a', 'explorerRowRevealed') + row('b', 'explorerRowRevealed') + row('c', 'explorerRowRevealed')
    const newMarkup = row('a', 'explorerRowRevealed explorerRowRevealedNext')
      + row('b', 'explorerRowRevealed explorerRowRevealedNext')
      + row('c', 'explorerRowRevealed')

    await expectSameComputed(page, scene(oldRules, oldMarkup), scene(newRules, newMarkup), probes)
  })
})
