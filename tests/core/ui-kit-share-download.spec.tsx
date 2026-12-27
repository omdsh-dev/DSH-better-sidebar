/**
 * Installed-client download: the ONE anchor exit hands the bytes to the OS
 * share sheet instead of navigating. An installed client (home-screen PWA,
 * mostly iPhone) has no download manager — the attachment navigation gets
 * eaten by the system's file page (WebKit Bug 290847) or does nothing. The
 * browser-tab / desktop displays keep the anchor navigation untouched.
 *
 * Six cases, both directions:
 *  ① installed → share receives the File (name from the route's `path`
 *    param, real size); the anchor exit is never clicked;
 *  ② NOT installed (reverse) → anchor clicked once, fetch/share never;
 *  ③ NOT capable (reverse) → anchor clicked once, share never, and the page
 *    gains no notice of any kind (the fallback is silent, by design);
 *  ④ the user closes the sheet (AbortError) → silence: no anchor, no notice;
 *  ⑤ share throws → the anchor lands EXACTLY once (never a second copy);
 *  ⑥ DownloadLink itself: installed → the click is intercepted
 *    (defaultPrevented, share reached); not installed → the event is not
 *    touched at all (defaultPrevented false, share never called).
 */
import type { Root } from 'react-dom/client'
import { createRoot } from 'react-dom/client'
import { act } from 'react-dom/test-utils'
// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DownloadLink, downloadOrShareFile } from '../../src/client/ui/kit.tsx'

// The act() environment flag (React 18.2 reads it before flushing effects).
import { setupReactAct } from '../test-utils.ts'

setupReactAct()

const DOWNLOAD_URL = 'https://dsh.example/sidebar/file?sessionId=s1&path=%2Ftmp%2Freport.pdf&cwd=%2Ftmp&download=1'
const BYTES = new Uint8Array([1, 2, 3, 4, 5])

/** Drive the standalone signal (the ONLY switch the code reads). */
function setStandalone(on: boolean): void {
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: (query: string) => ({ matches: on && query === '(display-mode: standalone)', media: query }),
  })
}

/** Drive the platform's File-sharing capability. */
function setShare(capable: boolean, share: ((data: ShareData) => Promise<void>) | undefined = undefined): void {
  Object.defineProperty(navigator, 'canShare', {
configurable: true,
value: () => capable,
})
  Object.defineProperty(navigator, 'share', { configurable: true, value: share ?? vi.fn(async () => {}) })
}

/** Let the (mock-)promise chain of one download run to completion. */
async function settle(): Promise<void> {
  await new Promise(resolve => setTimeout(resolve, 0))
}

beforeEach(() => {
  setStandalone(false)
  setShare(false)
  vi.stubGlobal('fetch', vi.fn(async () => ({
    ok: true,
    blob: async () => new Blob([BYTES], { type: 'application/pdf' }),
  })))
  // The fallback exit builds a hidden anchor and clicks it — this spy sees
  // exactly those clicks (dispatched events do not go through .click()).
  vi.spyOn(HTMLAnchorElement.prototype, 'click')
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  document.body.innerHTML = ''
})

describe('installed-client download (share sheet) vs anchor download', () => {
  it('① installed: share receives the File (name + size), no anchor click', async () => {
    setStandalone(true)
    setShare(true)
    await act(async () => {
      downloadOrShareFile(DOWNLOAD_URL)
      await settle()
    })
    const share = navigator.share as ReturnType<typeof vi.fn>
    expect(share).toHaveBeenCalledTimes(1)
    const shareData = share.mock.calls[0]![0] as ShareData
    const files = Array.from(shareData.files!)
    expect(files).toHaveLength(1)
    expect(files[0]!.name).toBe('report.pdf')
    expect(files[0]!.size).toBe(BYTES.length)
    expect(vi.mocked(HTMLAnchorElement.prototype.click)).not.toHaveBeenCalled()
  })

  it('② reverse: not installed → the anchor exit, fetch/share never called', async () => {
    setStandalone(false)
    setShare(true)
    await act(async () => {
      downloadOrShareFile(DOWNLOAD_URL)
      await settle()
    })
    expect(vi.mocked(HTMLAnchorElement.prototype.click)).toHaveBeenCalledTimes(1)
    expect(vi.mocked(fetch)).not.toHaveBeenCalled()
    expect(navigator.share).not.toHaveBeenCalled()
  })

  it('③ reverse: no File-sharing capability → anchor once, silently, fetch never', async () => {
    setStandalone(true)
    setShare(false)
    const before = document.body.innerHTML
    await act(async () => {
      downloadOrShareFile(DOWNLOAD_URL)
      await settle()
    })
    expect(vi.mocked(HTMLAnchorElement.prototype.click)).toHaveBeenCalledTimes(1)
    // Capability is asked BEFORE spending the fetch.
    expect(vi.mocked(fetch)).not.toHaveBeenCalled()
    expect(navigator.share).not.toHaveBeenCalled()
    // Silent fallback: no notice element of any kind is left in the page.
    expect(document.body.innerHTML, 'the page must gain no notice').toBe(before)
  })

  it('④ the user closes the sheet (AbortError): no anchor, no notice', async () => {
    setStandalone(true)
    setShare(true, vi.fn(async () => {
      throw Object.assign(new Error('cancelled'), { name: 'AbortError' })
    }))
    const before = document.body.innerHTML
    await act(async () => {
      downloadOrShareFile(DOWNLOAD_URL)
      await settle()
    })
    expect(vi.mocked(HTMLAnchorElement.prototype.click)).not.toHaveBeenCalled()
    expect(document.body.innerHTML, 'a cancelled share must stay silent').toBe(before)
  })

  it('⑤ share throws: the anchor fallback lands exactly once', async () => {
    setStandalone(true)
    setShare(true, vi.fn(async () => {
      throw new TypeError('share blew up')
    }))
    await act(async () => {
      downloadOrShareFile(DOWNLOAD_URL)
      await settle()
    })
    expect(vi.mocked(HTMLAnchorElement.prototype.click)).toHaveBeenCalledTimes(1)
  })

  it('⑥ DownloadLink: installed intercepts the click, not installed never does', async () => {
    const container = document.createElement('div')
    document.body.append(container)
    const root: Root = createRoot(container)
    await act(async () => { root.render(<DownloadLink href={DOWNLOAD_URL}>Download</DownloadLink>) })
    const link = container.querySelector('a')!

    // Not installed: the event is not touched — the browser's own download.
    setStandalone(false)
    setShare(true)
    let event = new MouseEvent('click', { bubbles: true, cancelable: true })
    await act(async () => {
      link.dispatchEvent(event)
      await settle()
    })
    expect(event.defaultPrevented, 'a browser-tab click must not be intercepted').toBe(false)
    expect(navigator.share).not.toHaveBeenCalled()

    // Installed: navigation blocked, the share chain reached instead.
    setStandalone(true)
    event = new MouseEvent('click', { bubbles: true, cancelable: true })
    await act(async () => {
      link.dispatchEvent(event)
      await settle()
    })
    expect(event.defaultPrevented, 'an installed-client click must block the eaten navigation').toBe(true)
    const share = navigator.share as ReturnType<typeof vi.fn>
    expect(share).toHaveBeenCalledTimes(1)
    const shareData = share.mock.calls[0]![0] as ShareData
    expect(Array.from(shareData.files!)[0]!.name).toBe('report.pdf')
    await act(async () => { root.unmount() })
  })
})
