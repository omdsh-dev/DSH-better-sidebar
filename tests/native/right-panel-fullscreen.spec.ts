/**
 * 宿主右侧面板全屏态的镜像（issue #1365）。
 *
 * 契约三条：
 *   1. 宿主的 `data-sidebar-right-panel` 是**唯一**权威 —— 本模块只读它、只判断
 *      「有没有元素带着 fullscreen」，不看可见性（与原来那条 `body:has(...)` 规则
 *      的匹配条件逐字一致，宿主流下的不可见副本同样算数）；
 *   2. 只在**答案变化**时写 `<body data-dsh-sidebar-fullscreen>` —— 标签本身是
 *      body 的属性变更，多写一次就会让 `.bottomPanel` 一族失效一次，正是这条
 *      优化要省掉的开销；
 *   3. 卸载（或插件停用）必须摘掉标签与观察者：留着标签，底部工作台会在一张
 *      并不存在的全屏面板前永久收起。
 */
// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  FULLSCREEN_BODY_ATTR,
  installRightPanelFullscreenFlag,
  syncRightPanelFullscreen,
} from '../../src/client/sidebar/right-panel-fullscreen.ts'

const PANEL_ATTR = 'data-sidebar-right-panel'

/** Let the MutationObserver callback run (it is a microtask, not a frame). */
const flush = (): Promise<void> => new Promise((resolve) => { setTimeout(resolve, 0) })

const mountPanel = (mode: string): HTMLDivElement => {
  const element = document.createElement('div')
  element.setAttribute(PANEL_ATTR, mode)
  document.body.append(element)
  return element
}

const disposers: (() => void)[] = []
const install = (): (() => void) => {
  const dispose = installRightPanelFullscreenFlag()
  disposers.push(dispose)
  return dispose
}

afterEach(() => {
  while (disposers.length > 0) disposers.pop()?.()
  document.body.innerHTML = ''
  document.body.removeAttribute(FULLSCREEN_BODY_ATTR)
})

describe('right-panel fullscreen mirror', () => {
  it('stays clear while the host panel is not fullscreen', () => {
    mountPanel('push')
    install()
    expect(document.body.hasAttribute(FULLSCREEN_BODY_ATTR)).toBe(false)
  })

  it('adopts a fullscreen panel that is already on screen at install time', () => {
    mountPanel('fullscreen')
    install()
    expect(document.body.hasAttribute(FULLSCREEN_BODY_ATTR)).toBe(true)
  })

  it('counts a retained (invisible) copy, exactly like the :has() rule did', () => {
    mountPanel('push')
    const retained = mountPanel('fullscreen')
    retained.style.display = 'none'
    retained.hidden = true
    expect(syncRightPanelFullscreen()).toBe(true)
    expect(document.body.hasAttribute(FULLSCREEN_BODY_ATTR)).toBe(true)
  })

  it('follows the host attribute both ways', async () => {
    const panel = mountPanel('push')
    install()
    panel.setAttribute(PANEL_ATTR, 'fullscreen')
    await flush()
    expect(document.body.hasAttribute(FULLSCREEN_BODY_ATTR)).toBe(true)
    panel.setAttribute(PANEL_ATTR, 'push')
    await flush()
    expect(document.body.hasAttribute(FULLSCREEN_BODY_ATTR)).toBe(false)
  })

  it('does not rewrite the body flag when the answer did not change', async () => {
    const panel = mountPanel('fullscreen')
    install()
    const writes = vi.spyOn(document.body, 'setAttribute')
    const removals = vi.spyOn(document.body, 'removeAttribute')
    // A second fullscreen copy and an unrelated attribute flip: the answer is
    // 'fullscreen' every time, so no body write may happen.
    mountPanel('fullscreen')
    panel.setAttribute('data-unrelated', 'x')
    await flush()
    panel.setAttribute(PANEL_ATTR, 'fullscreen')
    await flush()
    expect(writes).not.toHaveBeenCalled()
    expect(removals).not.toHaveBeenCalled()
  })

  it('drops the flag and the observer when disposed', async () => {
    const panel = mountPanel('fullscreen')
    const dispose = install()
    expect(document.body.hasAttribute(FULLSCREEN_BODY_ATTR)).toBe(true)
    dispose()
    expect(document.body.hasAttribute(FULLSCREEN_BODY_ATTR)).toBe(false)
    panel.setAttribute(PANEL_ATTR, 'push')
    await flush()
    expect(document.body.hasAttribute(FULLSCREEN_BODY_ATTR)).toBe(false)
  })
})
