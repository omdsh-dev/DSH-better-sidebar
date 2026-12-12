/**
 * The built-in raster image viewer: continuous pixel-accurate zoom, pan, and
 * pixel grid.
 *
 * Why this owns images again: DSH's `ui-sidebar-documentpreview` renders
 * images but cannot name a pixel or show a pixel grid. The plugin's own
 * viewer keeps the bitmap at its natural size and applies ONE
 * `translate(tx,ty) scale(s)` transform, so 100% is exactly one image pixel per
 * CSS pixel, and `image-rendering: pixelated` keeps every magnified pixel a
 * whole device-pixel block (no interpolation, no invented pixels).
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import type {
  CSSProperties,
  MouseEvent as ReactMouseEvent,
  PointerEvent as ReactPointerEvent,
  ReactNode,
  SyntheticEvent,
} from 'react'
import { IconPlusOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { downloadUrl } from '../shell/api.ts'
import {
  IconFitWindowOutline16,
  IconMinusOutline16,
} from '../shell/icons.tsx'
import {
  PIXEL_GRID_MIN_SCALE,
  clampTransform,
  fitTransform,
  formatZoom,
  pixelUnderStage,
  quantizeZoom,
  zoomAt,
  type ImageSize,
  type PixelPoint,
  type StagePoint,
  type StageSize,
  type ViewTransform,
} from './image-view.ts'
import { t } from '../locales/index.ts'
import type { FileViewerProps } from '../service.ts'
import { DownloadLink } from '../ui/index.ts'
import css from './image-preview.module.css'

/** One in-flight pan gesture. */
interface PanInteraction {
  pointerId: number
  start: StagePoint
  view: ViewTransform
  /** Which physical button started the gesture. */
  button: 'left' | 'middle' | 'right'
  /** Whether a right-button gesture has passed the drag threshold. */
  moved: boolean
}

/** How far a right-button drag must travel before it is a pan, not a menu click. */
const RIGHT_DRAG_THRESHOLD = 4

/** How much one wheel notch multiplies the scale (trackpad events are finer). */
const WHEEL_ZOOM_RATE = 0.0015

/** The host's shared menu service (structurally typed: the plugin must not
 *  depend on the host package, and an older host simply has no such service). */
interface ImageContextMenus {
  open: (
    target: {
      kind: 'image'
      value: { sessionId: string; path: string; url: string; name: string; mediaType: string }
    },
    point: { x: number; y: number },
  ) => void
  close?: () => void
}

/** The media type the host menu needs for one raster extension. */
function imageMediaType(path: string): string {
  const ext = path.slice(path.lastIndexOf('.') + 1).toLowerCase()
  switch (ext) {
    case 'jpg':
    case 'jpeg': return 'image/jpeg'
    case 'gif': return 'image/gif'
    case 'webp': return 'image/webp'
    case 'bmp': return 'image/bmp'
    case 'ico': return 'image/x-icon'
    default: return 'image/png'
  }
}

/**
 * The stage's screen size. Read from the DOM on demand: the viewer only needs
 * it when the reader zooms or pans, so a ResizeObserver-driven state store
 * would re-render for sizes nobody is using.
 */
function stageSizeOf(stage: HTMLDivElement | null): StageSize {
  if (stage === null) return { width: 0, height: 0 }
  const rect = stage.getBoundingClientRect()
  return { width: rect.width, height: rect.height }
}

export function ImagePreview(props: FileViewerProps): ReactNode {
  // A new file in the same tab must be a fresh viewer instance: a cached
  // bitmap can fire `load` before any effect-based reset would run. Keying the
  // document body makes the reset structural instead of a race.
  return (
    <ImagePreviewDocument
      key={`${props.scope.sessionId}\u0000${props.path}\u0000${props.mediaUrl ?? ''}`}
      {...props}
    />
  )
}

function ImagePreviewDocument(props: FileViewerProps): ReactNode {
  const { scope, path, title, mediaUrl } = props
  /** The host's shared menu service, when this host provides it. */
  const menus = (props.ctx as { get?: (id: string) => unknown }).get?.('contextMenus') as ImageContextMenus | undefined

  /** The decoded image size; `null` until the bitmap reports it. */
  const [image, setImage] = useState<ImageSize | null>(null)
  /** Zoom + pan. Always clamped to the current stage by the setters below. */
  const [view, setView] = useState<ViewTransform>({ scale: 1, tx: 0, ty: 0 })
  /** A pointer pan is active right now. */
  const [panning, setPanning] = useState(false)
  /** The pixel under the pointer, for the status bar. */
  const [hover, setHover] = useState<PixelPoint | null>(null)
  const [failed, setFailed] = useState(false)

  const stageRef = useRef<HTMLDivElement | null>(null)
  const imageRef = useRef<ImageSize | null>(null)
  const viewRef = useRef(view)
  viewRef.current = view
  /** Whether the view still follows the stage size (the reader has not moved it). */
  const fitRef = useRef(true)
  const interactionRef = useRef<PanInteraction | null>(null)
  /** A right-button drag happened, so the contextmenu that follows must not open. */
  const suppressMenuRef = useRef(false)

  /**
   * Commit a clamped view. `fitted` records whether the reader owns the view:
   * a fitted image keeps refitting on panel resize, a moved one does not.
   */
  const commitView = useCallback((next: ViewTransform, fitted: boolean): void => {
    const current = imageRef.current
    if (current === null) return
    fitRef.current = fitted
    setView(clampTransform(next, current, stageSizeOf(stageRef.current)))
  }, [])

  /** Fit the whole image, centered, never past 100%. */
  const fitImage = useCallback((): void => {
    const current = imageRef.current
    if (current === null) return
    fitRef.current = true
    setView(fitTransform(current, stageSizeOf(stageRef.current)))
  }, [])

  /** Zoom by `factor` around the stage center (toolbar buttons). */
  const zoomBy = useCallback((factor: number): void => {
    const current = imageRef.current
    if (current === null) return
    const stage = stageSizeOf(stageRef.current)
    const anchor = { x: stage.width / 2, y: stage.height / 2 }
    const scale = quantizeZoom(viewRef.current.scale * factor)
    commitView(zoomAt(viewRef.current, scale, anchor), false)
  }, [commitView])

  /** Jump to 100% around the stage center. */
  const actualSize = useCallback((): void => {
    const stage = stageSizeOf(stageRef.current)
    const anchor = { x: stage.width / 2, y: stage.height / 2 }
    commitView(zoomAt(viewRef.current, 1, anchor), false)
  }, [commitView])

  const onImageLoad = useCallback((event: SyntheticEvent<HTMLImageElement>): void => {
    const width = event.currentTarget.naturalWidth
    const height = event.currentTarget.naturalHeight
    if (width <= 0 || height <= 0) return
    const decoded = { width, height }
    imageRef.current = decoded
    setImage(decoded)
    setFailed(false)
    fitRef.current = true
    setView(fitTransform(decoded, stageSizeOf(stageRef.current)))
  }, [])

  // Refit while the reader has not taken over the view. A parked tab that
  // becomes visible again (or a sidebar resize) must not leave the image
  // hanging off-center.
  useEffect(() => {
    const stage = stageRef.current
    if (stage === null || image === null) return
    const observer = new ResizeObserver(() => {
      const size = stageSizeOf(stage)
      if (fitRef.current) {
        setView(fitTransform(image, size))
        return
      }
      // The reader owns the view, but a shrunken panel must not leave the
      // image panned entirely off-screen.
      setView(previous => clampTransform(previous, image, size))
    })
    observer.observe(stage)
    return () => observer.disconnect()
  }, [image])

  // Wheel zoom must prevent the page from scrolling, and React's synthetic
  // wheel listener is passive — a native non-passive listener is required.
  useEffect(() => {
    const stage = stageRef.current
    if (stage === null) return
    const onWheel = (event: WheelEvent): void => {
      const current = imageRef.current
      if (current === null) return
      event.preventDefault()
      const rect = stage.getBoundingClientRect()
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? rect.height : 1
      const factor = Math.exp(-event.deltaY * unit * WHEEL_ZOOM_RATE)
      const scale = quantizeZoom(viewRef.current.scale * factor)
      if (scale === viewRef.current.scale) return
      const anchor = { x: event.clientX - rect.left, y: event.clientY - rect.top }
      fitRef.current = false
      setView(clampTransform(
        zoomAt(viewRef.current, scale, anchor),
        current,
        { width: rect.width, height: rect.height },
      ))
    }
    stage.addEventListener('wheel', onWheel, { passive: false })
    return () => { stage.removeEventListener('wheel', onWheel) }
  }, [])

  /** One pointer event in stage coordinates. */
  const stagePointOf = (event: ReactPointerEvent<HTMLDivElement>): StagePoint => {
    const rect = event.currentTarget.getBoundingClientRect()
    return { x: event.clientX - rect.left, y: event.clientY - rect.top }
  }

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const current = imageRef.current
    if (current === null) return
    if (event.button !== 0 && event.button !== 1 && event.button !== 2) return
    // A fresh gesture starts with no pending menu suppression. A plain right
    // click must always reach the platform menu (desktop hosts put copy /
    // image actions there), so the right button is NOT prevented here.
    suppressMenuRef.current = false
    if (event.button === 2) {
      event.currentTarget.setPointerCapture?.(event.pointerId)
      interactionRef.current = {
        pointerId: event.pointerId,
        start: stagePointOf(event),
        view: viewRef.current,
        button: 'right',
        moved: false,
      }
      return
    }
    event.preventDefault()
    event.currentTarget.setPointerCapture?.(event.pointerId)
    interactionRef.current = {
      pointerId: event.pointerId,
      start: stagePointOf(event),
      view: viewRef.current,
      button: event.button === 1 ? 'middle' : 'left',
      moved: true,
    }
    setPanning(true)
  }

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const current = imageRef.current
    if (current === null) return
    const point = stagePointOf(event)
    const interaction = interactionRef.current
    if (interaction === null) {
      const pixel = pixelUnderStage(viewRef.current, point, current)
      setHover(previous => (
        previous?.x === pixel?.x && previous?.y === pixel?.y ? previous : pixel
      ))
      return
    }
    if (interaction.pointerId !== event.pointerId) return
    if (interaction.button === 'right' && !interaction.moved) {
      // Below the threshold this is still a "right click": leave the view
      // alone so the menu action never nudges the picture.
      const travel = Math.hypot(point.x - interaction.start.x, point.y - interaction.start.y)
      if (travel < RIGHT_DRAG_THRESHOLD) return
      interaction.moved = true
      suppressMenuRef.current = true
      setPanning(true)
      // A right-drag is a pan, not a menu gesture: dismiss a menu left open
      // by an earlier right click (the host ignores right-button downs).
      menus?.close?.()
    }
    commitView({
      scale: interaction.view.scale,
      tx: interaction.view.tx + (point.x - interaction.start.x),
      ty: interaction.view.ty + (point.y - interaction.start.y),
    }, false)
  }

  const endInteraction = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const interaction = interactionRef.current
    if (interaction === null || interaction.pointerId !== event.pointerId) return
    interactionRef.current = null
    setPanning(false)
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
  }

  /**
   * A right-drag pan suppresses the menu for its gesture. A plain right click
   * opens the host's shared image menu (copy image / download / save as /
   * reveal), exactly as the host's own preview would: the viewer supplies the
   * captured image target and the host resolves the actions.
   */
  const onContextMenu = (event: ReactMouseEvent<HTMLDivElement>): void => {
    if (suppressMenuRef.current) {
      event.preventDefault()
      suppressMenuRef.current = false
      return
    }
    if (menus === undefined || mediaUrl === undefined) return
    event.preventDefault()
    menus.open({
      kind: 'image',
      value: {
        sessionId: scope.sessionId,
        path,
        url: mediaUrl,
        name: title,
        mediaType: imageMediaType(path),
      },
    }, { x: event.clientX, y: event.clientY })
  }

  const onPointerLeave = (): void => {
    if (interactionRef.current === null) {
      setHover(null)
    }
  }

  /** The zoom buttons are inert until the bitmap reports a size. */
  const ready = image !== null && !failed
  const zoomLabel = formatZoom(view.scale)
  const displayWidth = image === null ? 0 : image.width * view.scale
  const displayHeight = image === null ? 0 : image.height * view.scale

  return (
    <div className={css.imageViewer}>
      <div className={css.imageToolbar}>
        <button
          type="button"
          className={css.imageToolButton}
          title={t('mermaidZoomOut')}
          aria-label={t('mermaidZoomOut')}
          disabled={!ready}
          onClick={() => { zoomBy(1 / 1.25) }}
        >
          <IconMinusOutline16 size={14} />
        </button>
        <button
          type="button"
          className={`${css.imageToolButton} ${css.imageZoomValue}`}
          title={t('imageActualSize')}
          aria-label={t('imageActualSize')}
          disabled={!ready}
          onClick={actualSize}
        >
          {ready ? zoomLabel : '—'}
        </button>
        <button
          type="button"
          className={css.imageToolButton}
          title={t('mermaidZoomIn')}
          aria-label={t('mermaidZoomIn')}
          disabled={!ready}
          onClick={() => { zoomBy(1.25) }}
        >
          <IconPlusOutlineRegular size={14} />
        </button>
        <button
          type="button"
          className={css.imageToolButton}
          title={t('imageFit')}
          aria-label={t('imageFit')}
          disabled={!ready}
          onClick={fitImage}
        >
          <IconFitWindowOutline16 size={14} />
        </button>
      </div>
      <div
        ref={stageRef}
        className={css.imageStage}
        data-tool="pan"
        data-panning={panning ? 'true' : undefined}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endInteraction}
        onPointerCancel={endInteraction}
        onPointerLeave={onPointerLeave}
        onContextMenu={onContextMenu}
      >
        {image !== null && (
          <div
            className={css.imageFrame}
            data-image-frame=""
            style={{
              left: view.tx,
              top: view.ty,
              width: displayWidth,
              height: displayHeight,
              ...(view.scale >= PIXEL_GRID_MIN_SCALE
                ? { backgroundSize: `${view.scale * 2}px ${view.scale * 2}px` }
                : {}),
            }}
          />
        )}
        <div
          className={css.imageCanvas}
          style={{
            width: image?.width ?? 1,
            height: image?.height ?? 1,
            transform: `translate(${view.tx}px, ${view.ty}px) scale(${view.scale})`,
          }}
        >
          {mediaUrl !== undefined && !failed && (
            <img
              className={css.imageBitmap}
              src={mediaUrl}
              alt={title}
              draggable={false}
              style={{
                opacity: image === null ? 0 : 1,
                imageRendering: view.scale >= 1 ? 'pixelated' : 'auto',
              }}
              onLoad={onImageLoad}
              onError={() => {
                imageRef.current = null
                setImage(null)
                setFailed(true)
              }}
              onDragStart={event => { event.preventDefault() }}
            />
          )}
        </div>
        {image !== null && view.scale >= PIXEL_GRID_MIN_SCALE && (
          <div
            className={css.imageGrid}
            data-image-grid=""
            style={{
              left: view.tx,
              top: view.ty,
              width: displayWidth,
              height: displayHeight,
              backgroundSize: `${view.scale}px ${view.scale}px`,
            } as CSSProperties}
          />
        )}
        {!failed && mediaUrl !== undefined && image === null && (
          <div className={css.imageNotice}>{t('loading')}</div>
        )}
        {(failed || mediaUrl === undefined) && (
          <div className={css.imageNotice}>
            <div>{t('imageLoadFailed')}</div>
            <DownloadLink href={downloadUrl(scope, path)}>{t('download')}</DownloadLink>
          </div>
        )}
      </div>
      <div className={css.imageStatus}>
        <span>{image === null ? '' : `${image.width} × ${image.height} px`}</span>
        <span className={css.imageStatusHint}>
          {ready ? t('imageHint') : ''}
        </span>
        <span>{ready ? zoomLabel : ''}</span>
        <span>{hover === null ? '' : `${hover.x}, ${hover.y}`}</span>
      </div>
    </div>
  )
}
