/**
 * Center-column tracking (extracted from sidebar.tsx, behavior identical):
 * the bottom workbench spans ONLY the app shell's center column ("squeezes
 * the agent output area") — it starts at the app sidebar's right edge and
 * ends at the details column's left edge. Measured directly from the
 * AppFrame's center column DOM (center-column.ts anchors on the conversation
 * slot host — `main.conversation` on DSH 0.1.5-alpha.2+, `conversation` on
 * alpha.1 — and walks up the transparent `display: contents` slot hosts to
 * the column; layout.css's center column) so the workbench tracks the
 * column's real horizontal edges. A frame that never appears keeps the
 * initial zero-size fallback (the panel renders at 0 width until measured).
 * The rect lives in a REF (not state): reacting per frame with setState
 * re-renders the whole Sidebar (every mounted tab) at animation cadence —
 * the visible toggle jank (#315). measureCenter writes the bottom panel's
 * edges directly (same DOM-write pattern as applyDrag) with zero React
 * work; while the bottom panel is closed it skips layout reads entirely,
 * and while the host marks the frame `[data-animating]` it debounces the
 * ResizeObserver measurement until the transition settles. `centerMeasured`
 * flips ONCE to gate the hidden→visible first-paint fallback.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { resolveCenterColumn } from './center-column.ts'

export function useCenterColumn(
  /** The bottom panel element: measureCenter writes its edges directly. */
  bottomRef: { readonly current: HTMLDivElement | null },
  /**
   * Opening the bottom panel measures immediately without tearing down or
   *  recreating the observers; a closed panel skips layout measurements.
   */
  bottomOpen: boolean | undefined,
) {
  const centerRectRef = useRef({ left: 0, right: 0 })
  const [centerMeasured, setCenterMeasured] = useState(false)
  // Refs keep the measure step stable across renders and let it skip work
  // mid-drag: during a width/corner drag the layout push resizes the center
  // column every frame, and reacting (setCenterRect → re-render) would
  // re-introduce the drag lag this shell deliberately avoids. applyDrag
  // writes the bottom panel's edges directly, so measurement pauses then.
  const centerColRef = useRef<HTMLElement | null>(null)
  const draggingRef = useRef(false)
  const bottomOpenRef = useRef(Boolean(bottomOpen))
  bottomOpenRef.current = Boolean(bottomOpen)
  const measureCenter = useCallback((): void => {
    if (draggingRef.current)
      return
    const col = centerColRef.current
    if (col === null)
      return
    if (!col.isConnected) {
      // The observed column was detached (HMR re-render swapped the node
      // in place): its rect is stale garbage. Drop the ref — the locate
      // chain re-runs on the next mutation/interval tick and picks up the
      // new column node (issue #248).
      centerColRef.current = null
      return
    }
    const rect = col.getBoundingClientRect()
    // Ref + direct DOM write (see the centerRectRef comment): the bottom
    // panel keeps tracking the center column per frame during the right
    // panel's open/close animation without re-rendering the shell. The
    // one-shot measured flip renders the panel visible once (a stale
    // {0,0} fallback would flash full-width).
    centerRectRef.current = { left: rect.left, right: rect.right }
    const bottom = bottomRef.current
    if (bottom !== null) {
      bottom.style.setProperty('left', `${rect.left}px`)
      bottom.style.setProperty('right', `${window.innerWidth - rect.right}px`)
    }
    setCenterMeasured(prev => (prev || true))
  }, [bottomRef])
  // Opening the bottom panel measures immediately without tearing down or
  // recreating the ResizeObserver and MutationObservers.
  useEffect(() => {
    if (!bottomOpen)
      return
    measureCenter()
    // The panel host is fixed to the viewport. Horizontal document scroll
    // moves the column's viewport edges without triggering ResizeObserver.
    let lastX = window.scrollX
    let frame: number | null = null
    const onScroll = (): void => {
      if (frame !== null || window.scrollX === lastX)
        return
      frame = requestAnimationFrame(() => {
        frame = null
        lastX = window.scrollX
        measureCenter()
      })
    }
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      window.removeEventListener('scroll', onScroll)
      if (frame !== null)
        cancelAnimationFrame(frame)
    }
  }, [bottomOpen, measureCenter])
  useEffect(() => {
    let disposed = false
    let observer: ResizeObserver | undefined
    let settleTimer: number | undefined
    const clearSettle = (): void => {
      if (settleTimer === undefined)
        return
      window.clearTimeout(settleTimer)
      settleTimer = undefined
    }
    const onCenterResize = (): void => {
      if (!bottomOpenRef.current)
        return
      const col = centerColRef.current
      if (col !== null && col.closest('[data-animating]') !== null) {
        clearSettle()
        settleTimer = window.setTimeout(() => {
          settleTimer = undefined
          if (!disposed && bottomOpenRef.current)
            measureCenter()
        }, 300)
        return
      }
      measureCenter()
    }
    // Locate the AppFrame's center column. The host wraps slot hosts in
    // [data-slot] containers: the conversation slot host (`main.conversation`)
    // sits inside the center column behind transparent `display: contents`
    // slot hosts, so the resolver walks up to the first ancestor that
    // renders a box — no hashed-class or positional dependency
    // (layout.css uses the same anchor). The shell swaps the boot page for
    // the AppFrame only AFTER boot settles, so the first query may miss it.
    // Never give up: watch #root's subtree (the swap and HMR re-renders
    // mutate it) and re-run this locator — querying once and bailing would
    // strand the panel at the zero-size fallback forever (observed: a 1px
    // sliver at the viewport's left edge).
    const locate = (): void => {
      if (disposed)
        return
      // Hot path (#403): streaming output mutates #root at token cadence.
      // Reuse a still-connected center column and only query after boot/HMR
      // detached the cached node.
      const col = resolveCenterColumn(centerColRef.current)
      if (col === undefined || !col.isConnected) {
        if (centerColRef.current !== null) {
          centerColRef.current.removeAttribute('data-dsh-center-col')
          centerColRef.current = null
          clearSettle()
          observer?.disconnect()
          observer = undefined
        }
        // No usable column: keep the slow safety net armed — this is the
        // state (boot before the AppFrame exists, HMR swap) that has no other
        // convergence path.
        startRetry()
        return
      }
      // A usable column is cached: the safety net stops. Its window equals the
      // old tick period, so a running table would re-validate on EVERY tick and
      // the query-free fast path could never apply. The two observers above
      // remain the recovery path (a swapped node mutates #root / <html style>).
      stopRetry()
      if (centerColRef.current !== col) {
        // A NEW column node (boot swap, HMR re-render, or a previous locate
        // that found nothing): attach the ResizeObserver to THIS node and
        // measure it once. Same-node size changes are the ResizeObserver's
        // job — no forced measurement here, because a forced
        // getBoundingClientRect per mutation would reflow the shell at
        // mutation cadence. The tag retargets with the ref: layout.css's
        // bottom-push rule anchors on [data-dsh-center-col], so exactly the
        // measured node carries it (a stale tag on a swapped-out node would
        // leave the push rule anchorless or doubled).
        centerColRef.current?.removeAttribute('data-dsh-center-col')
        centerColRef.current = col
        col.setAttribute('data-dsh-center-col', '')
        clearSettle()
        observer?.disconnect()
        observer = new ResizeObserver(onCenterResize)
        observer.observe(col)
        if (bottomOpenRef.current)
          measureCenter()
      }
    }
    // Last-resort safety net (issue #248): the slow re-locate runs ONLY while
    // no usable column is cached. It used to run unconditionally every 1.5s,
    // which is exactly CENTER_COLUMN_REVALIDATE_MS — so the cached-node fast
    // path could never apply: every tick fell due the moment it fired and paid
    // the full document selector + computed-style ancestor walk. Now the
    // cached column stops this table, and a detached/missing column starts it
    // again: the no-column state is the one that has no other convergence path
    // (boot before the AppFrame exists, HMR re-renders, #root swaps).
    //
    // `window.setInterval` (not the bare global): the client runs in the
    // browser, where the id is a number — the bare global resolves to Node's
    // Timeout under this tsconfig.
    let retry: number | undefined
    const stopRetry = (): void => {
      if (retry === undefined)
        return
      window.clearInterval(retry)
      retry = undefined
    }
    const startRetry = (): void => {
      if (retry !== undefined)
        return
      retry = window.setInterval(locate, 1500)
    }
    locate()
    // rAF-debounce the mutation watchers: #root's subtree changes at chat
    // cadence (streaming turns), and locate() itself must stay cheap.
    let locateFrame: number | null = null
    const scheduleLocate = (): void => {
      if (locateFrame !== null)
        return
      // Mid-drag every frame writes --dsh-sidebar-* on <html>'s style
      // attribute, which is the mutation this watcher observes — relocating
      // per drag frame is pointless (the center column node cannot change
      // while the pointer is captured) and adds locator work to every
      // frame's budget (#315). The slow safety net still covers any node
      // swap that somehow lands mid-drag.
      if (draggingRef.current)
        return
      locateFrame = requestAnimationFrame(() => {
        locateFrame = null
        locate()
      })
    }
    const watcher = new MutationObserver(scheduleLocate)
    const root = document.getElementById('root')
    if (root !== null)
      watcher.observe(root, { childList: true, subtree: true })
    // The layout push writes --dsh-sidebar-* on <html>. A HMR re-activation
    // clears those variables on teardown and re-writes them on setup — and
    // that is also the moment the shell may have re-created the center
    // column under a REUSED #root child (React swaps nodes in place, so
    // #root's childList never changes and the watcher above never fires).
    // Watching <html>'s style attribute catches that re-sync: the push
    // rewrite re-locates and re-measures, so the bottom panel recovers
    // instead of staying hidden on a stale {0,0} center rect.
    const htmlStyleWatcher = new MutationObserver(scheduleLocate)
    htmlStyleWatcher.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['style'],
    })
    return () => {
      disposed = true
      clearSettle()
      if (locateFrame !== null)
        cancelAnimationFrame(locateFrame)
      stopRetry()
      observer?.disconnect()
      watcher.disconnect()
      htmlStyleWatcher.disconnect()
      centerColRef.current?.removeAttribute('data-dsh-center-col')
      centerColRef.current = null
    }
  }, [measureCenter])

  return {
    centerColRef,
    centerRectRef,
    centerMeasured,
    measureCenter,
    draggingRef,
  }
}
