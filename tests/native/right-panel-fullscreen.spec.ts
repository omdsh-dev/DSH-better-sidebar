/**
 * 宿主右侧面板全屏态的镜像（issue #1365）。
 *
 * 契约三条：
 *   1. 只镜像当前会话的全屏面板；归属未知时仍按全屏标记判断。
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
} from '../../src/client/shell/right-panel-fullscreen.ts'

const PANEL_ATTR = 'data-sidebar-right-panel'

/** Let the MutationObserver callback run (it is a microtask, not a frame). */
const flush = (): Promise<void> => new Promise((resolve) => { setTimeout(resolve, 0) })

function mountPanel(mode: string, sessionId?: string): HTMLDivElement {
  const element = document.createElement('div')
  element.setAttribute(PANEL_ATTR, mode)
  if (sessionId !== undefined)
    element.dataset.sidebarRightSession = sessionId
  document.body.append(element)
  return element
}

const disposers: (() => void)[] = []
function install(getOwnerSessionId?: () => string | undefined): (() => void) {
  const dispose = installRightPanelFullscreenFlag(getOwnerSessionId)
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

  it('resyncs on conversation switches without any panel mutation', () => {
    mountPanel('fullscreen', 'A')
    mountPanel('push', 'B')
    expect(syncRightPanelFullscreen('A')).toBe(true)
    expect(document.body.hasAttribute(FULLSCREEN_BODY_ATTR)).toBe(true)
    expect(syncRightPanelFullscreen('B')).toBe(false)
    expect(document.body.hasAttribute(FULLSCREEN_BODY_ATTR)).toBe(false)
    expect(syncRightPanelFullscreen()).toBe(true)
    expect(document.body.hasAttribute(FULLSCREEN_BODY_ATTR)).toBe(true)
  })

  it.each([undefined, ''])('includes a fullscreen panel with session marker %s', (marker) => {
    mountPanel('fullscreen', marker)
    expect(syncRightPanelFullscreen('B')).toBe(true)
    expect(document.body.hasAttribute(FULLSCREEN_BODY_ATTR)).toBe(true)
  })

  it('reads the current owner on install and when host markers change', async () => {
    const panel = mountPanel('fullscreen', 'A')
    const other = mountPanel('push', 'B')
    let owner = 'B'
    install(() => owner)
    expect(document.body.hasAttribute(FULLSCREEN_BODY_ATTR)).toBe(false)
    owner = 'A'
    other.setAttribute(PANEL_ATTR, 'fullscreen')
    await flush()
    expect(document.body.hasAttribute(FULLSCREEN_BODY_ATTR)).toBe(true)
    panel.dataset.sidebarRightSession = 'B'
    await flush()
    expect(document.body.hasAttribute(FULLSCREEN_BODY_ATTR)).toBe(false)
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
    panel.dataset.sidebarRightSession = 'A'
    await flush()
    expect(document.body.hasAttribute(FULLSCREEN_BODY_ATTR)).toBe(false)
  })
})
