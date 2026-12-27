import type { MenuEntry } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type {
  CSSProperties,
  MouseEvent as ReactMouseEvent,
  ReactNode,
  PointerEvent as ReactPointerEvent,
  SyntheticEvent,
} from 'react'
import type { FileViewerProps } from '../service.ts'
import type {
  EdgePoint,
  ImageSize,
  PixelPoint,
  StagePoint,
  StageSize,
  ViewTransform,
} from './image-view.ts'
import { IconChevronDownOutlineRegular, IconPlusOutlineRegular, IconTrashOutlineRegular, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives/client'
/**
 * The built-in raster image viewer: continuous pixel-accurate zoom, pan, pixel
 * grid (> 1000%), and (when enabled in settings) single-axis / two-axis
 * distance measurement, endpoint handle resizing, select-and-move, per-line
 * eraser, auto-scroll while dragging, and pixel readout.
 *
 * The bitmap keeps its natural size and shares ONE `translate(tx,ty) scale(s)`
 * container with the measurement SVG geometry, so 100% is exactly one image
 * pixel per CSS pixel, `image-rendering: pixelated` keeps every magnified pixel
 * a whole device-pixel block, and measured lines can never drift off pixel
 * borders at fractional zoom.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { t } from '../locales/index.ts'
import { downloadUrl } from '../shell/api.ts'
import {
  IconEraseOutline16,
  IconHandOutline16,
  IconMeasureAreaOutline16,
  IconMeasureAxisOutline16,
  IconMeasureLineOutline16,
  IconMinusOutline16,
  IconSelectOutline16,
} from '../shell/icons.tsx'
import { DownloadLink, Menu } from '../ui/index.ts'
import css from './image-preview.module.css'
import {
  autoScrollDelta,
  checkerTileSize,
  clampTransform,
  constrainAxis,
  coveredRect,
  distanceOf,
  distanceToRectBorder,
  distanceToSegment,
  edgeToStage,
  endpointPixel,
  fitTransform,
  formatZoom,
  layoutMeasurementLabels,
  layoutRectLabels,
  PIXEL_GRID_MIN_SCALE,
  pixelUnderStage,
  quantizeZoom,
  resizeRectCorner,
  resizeSegmentEndpoint,
  snapToEdge,
  stageToEdge,
  translateSegment,
  zoomAt,
} from './image-view.ts'

/** One measurement kind: an axis-locked line, a free two-axis line, or a rectangle. */
type MeasureTool = 'axis' | 'distance' | 'rect'

/** The active input mode of the stage. */
type Tool = 'pan' | 'select' | 'erase' | MeasureTool

/** Which handle of a measurement is being targeted. */
type HandleKey = 'a' | 'b' | 'tl' | 'tr' | 'bl' | 'br'

/** One committed distance measurement, in snapped image edge coordinates. */
interface Annotation {
  id: number
  kind: MeasureTool
  a: EdgePoint
  b: EdgePoint
}

/** The measurement being dragged (not yet committed). */
type Draft = Omit<Annotation, 'id'>

/** Hover cursor hint over an existing measurement handle or body. */
type HoverAction = 'move' | 'resize-ew' | 'resize-ns' | 'resize-nwse' | 'resize-nesw' | null

/** One in-flight pointer gesture. */
type Interaction
  = | {
    mode: 'pan'
    pointerId: number
    start: StagePoint
    view: ViewTransform
    /** Which physical button started the gesture (right = temporary pan). */
    button: 'left' | 'middle' | 'right'
    /** Whether a right-button gesture has passed the drag threshold. */
    moved: boolean
  }
  | {
    mode: 'measure'
    pointerId: number
    kind: MeasureTool
    a: EdgePoint
    b: EdgePoint
  }
  | {
    mode: 'resize'
    pointerId: number
    annotationId: number
    kind: MeasureTool
    handle: HandleKey
    /** The stationary opposite endpoint or corner. */
    fixed: EdgePoint
    /** Original moving endpoint or corner (locks a segment's direction ray or a rect corner's quadrant). */
    originMoving: EdgePoint
  }
  | {
    mode: 'move'
    pointerId: number
    annotationId: number
    /** Pointer position in image edges at drag start. */
    startEdge: EdgePoint
    originA: EdgePoint
    originB: EdgePoint
  }

/** Any gesture that can drive edge auto-scroll while dragging. */
type AutoScrollInteraction = Exclude<Interaction, { mode: 'pan' }>

/** How far a right-button drag must travel before it is a pan, not a menu click. */
const RIGHT_DRAG_THRESHOLD = 4

/** How close a pointer must land to a line/handle to hit it, in CSS px. */
const HIT_RADIUS = 8

/** The hovered measurement under the eraser or selection, in CSS px. */
const HIGHLIGHT_STROKE = 5

/** Endpoint handle dot radius in CSS px (fixed 8 px diameter, no hover resize). */
const HANDLE_RADIUS = 4

/** How much one wheel notch multiplies the scale (trackpad events are finer). */
const WHEEL_ZOOM_RATE = 0.0015

/** Preset zoom levels offered in the zoom percentage dropdown menu. */
const ZOOM_PRESETS = [0.25, 0.5, 1, 2, 4, 8, 16, 32] as const

/** Minimum horizontal gap (CSS px) between adjacent bottom toolbar capsules. */
const TOOLBAR_MIN_GAP = 10

/** Toolbar layout state derived from the real capsule widths and viewer width. */
type ToolbarLayout = 'centered' | 'pinned-right' | 'pinned-left' | 'stacked'

/**
 * The host's shared menu service (structurally typed: the plugin must not
 * depend on the host package, and an older host simply has no such service).
 */
interface ImageContextMenus {
  open: (
    target: {
      kind: 'image'
      value: { sessionId: string, path: string, url: string, name: string, mediaType: string }
    },
    point: { x: number, y: number },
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

/** Format a pixel length: whole numbers stay clean, diagonals keep 2 decimals. */
function formatLength(length: number): string {
  if (Math.abs(length - Math.round(length)) < 1e-6)
    return String(Math.round(length))
  return length.toFixed(2)
}

/** Pick the resize cursor that matches a segment's orientation or a rectangle corner. */
function resizeCursorFor(annotation: Annotation, handle: HandleKey): HoverAction {
  if (annotation.kind === 'rect') {
    return handle === 'tl' || handle === 'br'
      ? 'resize-nwse'
      : 'resize-nesw'
  }
  const dx = annotation.b.x - annotation.a.x
  const dy = annotation.b.y - annotation.a.y
  if (dy === 0)
    return 'resize-ew'
  if (dx === 0)
    return 'resize-ns'
  return dx * dy > 0
    ? 'resize-nwse'
    : 'resize-nesw'
}

/**
 * The stage's screen size. Read from the DOM on demand: the viewer only needs
 * it when the reader zooms or pans, so a ResizeObserver-driven state store
 * would re-render for sizes nobody is using.
 */
function stageSizeOf(stage: HTMLDivElement | null): StageSize {
  if (stage === null)
    return { width: 0, height: 0 }
  const rect = stage.getBoundingClientRect()
  return { width: rect.width, height: rect.height }
}

/** One bare red label centered on its collision-avoided screen-space box. */
function MeasureLabel(props: {
  kind: 'result' | 'point'
  centerX: number
  centerY: number
  text: string
}): ReactNode {
  return (
    <span
      className={`${css.imageLabel} ${props.kind === 'result'
        ? css.imageLabelResult
        : css.imageLabelPoint}`}
      style={{
        left: props.centerX,
        top: props.centerY,
        transform: 'translate(-50%, -50%)',
      }}
    >
      {props.text}
    </span>
  )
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
  const { scope, path, title, mediaUrl, store } = props
  /** The host's shared menu service, when this host provides it. */
  const menus = (props.ctx as { get?: (id: string) => unknown }).get?.('contextMenus') as ImageContextMenus | undefined

  /**
   * Per-viewer opt-in toggle (`settings.toggles` on the `image` viewer): off by
   * default so the viewer keeps P1's minimal host-like surface; when on, the
   * single-row measurement capsule and pixel readout stay visible.
   */
  const measureToolsEnabled = useSyncExternalStore(
    useCallback((callback: () => void) => store?.subscribe?.(callback) ?? (() => {}), [store]),
    useCallback(() => store?.getSnapshot?.()?.prefs?.imageMeasureTools === true, [store]),
    useCallback(() => store?.getSnapshot?.()?.prefs?.imageMeasureTools === true, [store]),
  )

  /** The decoded image size; `null` until the bitmap reports it. */
  const [image, setImage] = useState<ImageSize | null>(null)
  /** Zoom + pan. Always clamped to the current stage by the setters below. */
  const [view, setView] = useState<ViewTransform>({ scale: 1, tx: 0, ty: 0 })
  /** Active tool when measurement tools are enabled (defaults to single-axis). */
  const [tool, setTool] = useState<Tool>('axis')
  /** A pointer pan is active right now (left/middle pan or right-drag pan). */
  const [panning, setPanning] = useState(false)
  /** A right-button drag pan is temporarily borrowing the hand's pressed state. */
  const [rightPanning, setRightPanning] = useState(false)
  /** The measurement under the eraser, so it can be highlighted before a click. */
  const [eraseHover, setEraseHover] = useState<number | null>(null)
  /** The measurement under (or being dragged by) the select tool. */
  const [selectHover, setSelectHover] = useState<number | null>(null)
  /** Stage cursor override when hovering a handle or draggable line body. */
  const [hoverAction, setHoverAction] = useState<HoverAction>(null)
  const [annotations, setAnnotations] = useState<readonly Annotation[]>([])
  const [draft, setDraft] = useState<Draft | null>(null)
  const [hover, setHover] = useState<PixelPoint | null>(null)
  const [failed, setFailed] = useState(false)
  /** Mirrors `fitRef` so the zoom menu can mark "Fit to window" as active. */
  const [fitted, setFitted] = useState(true)
  const [zoomMenuOpen, setZoomMenuOpen] = useState(false)
  const [zoomMenuPoint, setZoomMenuPoint] = useState<{ x: number, y: number } | undefined>(undefined)
  const [toolbarLayout, setToolbarLayout] = useState<ToolbarLayout>('centered')

  const stageRef = useRef<HTMLDivElement | null>(null)
  const toolbarRef = useRef<HTMLDivElement | null>(null)
  const infoPillRef = useRef<HTMLDivElement | null>(null)
  const zoomPillRef = useRef<HTMLDivElement | null>(null)
  const toolsPillRef = useRef<HTMLDivElement | null>(null)
  const zoomTriggerRef = useRef<HTMLButtonElement | null>(null)
  const imageRef = useRef<ImageSize | null>(null)
  const viewRef = useRef(view)
  viewRef.current = view
  /** Whether the view still follows the stage size (the reader has not moved it). */
  const fitRef = useRef(true)
  const interactionRef = useRef<Interaction | null>(null)
  const nextIdRef = useRef(0)
  /** Latest pointer stage point for an in-flight measurement/edit (read by auto-scroll). */
  const gesturePointRef = useRef<StagePoint | null>(null)
  /** Pending animation frame for edge auto-scroll. */
  const autoScrollRef = useRef<number | null>(null)
  /** A right-button drag happened, so the contextmenu that follows must not open. */
  const suppressMenuRef = useRef(false)

  /** Effective tool on the stage: always pan when measurement tools are off. */
  const activeTool: Tool = measureToolsEnabled ? tool : 'pan'

  const stopAutoScroll = useCallback((): void => {
    if (autoScrollRef.current !== null) {
      cancelAnimationFrame(autoScrollRef.current)
      autoScrollRef.current = null
    }
  }, [])

  // Cancel any pending auto-scroll frame on unmount or when measurement tools
  // are turned off mid-gesture.
  useEffect(() => {
    if (!measureToolsEnabled) {
      stopAutoScroll()
      gesturePointRef.current = null
      if (interactionRef.current !== null && interactionRef.current.mode !== 'pan') {
        interactionRef.current = null
      }
    }
    return () => { stopAutoScroll() }
  }, [measureToolsEnabled, stopAutoScroll])

  /**
   * Commit a clamped view. `fitted` records whether the reader owns the view:
   * a fitted image keeps refitting on panel resize, a moved one does not.
   */
  const commitView = useCallback((next: ViewTransform, isFitted: boolean): void => {
    const current = imageRef.current
    if (current === null)
      return
    fitRef.current = isFitted
    setFitted(isFitted)
    const clamped = clampTransform(next, current, stageSizeOf(stageRef.current))
    viewRef.current = clamped
    setView(clamped)
  }, [])

  /** Fit the whole image, centered, never past 100%. */
  const fitImage = useCallback((): void => {
    const current = imageRef.current
    if (current === null)
      return
    fitRef.current = true
    setFitted(true)
    const fittedView = fitTransform(current, stageSizeOf(stageRef.current))
    viewRef.current = fittedView
    setView(fittedView)
  }, [])

  /** Zoom by `factor` around the stage center (toolbar buttons). */
  const zoomBy = useCallback((factor: number): void => {
    const current = imageRef.current
    if (current === null)
      return
    const stage = stageSizeOf(stageRef.current)
    const anchor = { x: stage.width / 2, y: stage.height / 2 }
    const scale = quantizeZoom(viewRef.current.scale * factor)
    commitView(zoomAt(viewRef.current, scale, anchor), false)
  }, [commitView])

  /** Jump to an explicit zoom scale around the stage center (zoom menu presets). */
  const zoomTo = useCallback((scale: number): void => {
    const stage = stageSizeOf(stageRef.current)
    const anchor = { x: stage.width / 2, y: stage.height / 2 }
    commitView(zoomAt(viewRef.current, quantizeZoom(scale), anchor), false)
  }, [commitView])

  const onImageLoad = useCallback((event: SyntheticEvent<HTMLImageElement>): void => {
    const width = event.currentTarget.naturalWidth
    const height = event.currentTarget.naturalHeight
    if (width <= 0 || height <= 0)
      return
    const decoded = { width, height }
    imageRef.current = decoded
    setImage(decoded)
    setFailed(false)
    fitRef.current = true
    setFitted(true)
    const fittedView = fitTransform(decoded, stageSizeOf(stageRef.current))
    viewRef.current = fittedView
    setView(fittedView)
  }, [])

  // Refit while the reader has not taken over the view. A parked tab that
  // becomes visible again (or a sidebar resize) must not leave the image
  // hanging off-center.
  useEffect(() => {
    const stage = stageRef.current
    if (stage === null || image === null)
      return
    const observer = new ResizeObserver(() => {
      const size = stageSizeOf(stage)
      if (fitRef.current) {
        const fitted = fitTransform(image, size)
        viewRef.current = fitted
        setView(fitted)
        return
      }
      // The reader owns the view, but a shrunken panel must not leave the
      // image panned entirely off-screen.
      setView((previous) => {
        const clamped = clampTransform(previous, image, size)
        viewRef.current = clamped
        return clamped
      })
    })
    observer.observe(stage)
    return () => observer.disconnect()
  }, [image])

  // Wheel zoom must prevent the page from scrolling, and React's synthetic
  // wheel listener is passive — a native non-passive listener is required.
  useEffect(() => {
    const stage = stageRef.current
    if (stage === null)
      return
    const onWheel = (event: WheelEvent): void => {
      const current = imageRef.current
      if (current === null)
        return
      event.preventDefault()
      const rect = stage.getBoundingClientRect()
      const unit = event.deltaMode === 1
        ? 16
        : event.deltaMode === 2
          ? rect.height
          : 1
      const factor = Math.exp(-event.deltaY * unit * WHEEL_ZOOM_RATE)
      const scale = quantizeZoom(viewRef.current.scale * factor)
      if (scale === viewRef.current.scale)
        return
      const anchor = { x: event.clientX - rect.left, y: event.clientY - rect.top }
      fitRef.current = false
      setFitted(false)
      const clamped = clampTransform(
        zoomAt(viewRef.current, scale, anchor),
        current,
        { width: rect.width, height: rect.height },
      )
      viewRef.current = clamped
      setView(clamped)
    }
    stage.addEventListener('wheel', onWheel, { passive: false })
    return () => { stage.removeEventListener('wheel', onWheel) }
  }, [])

  /** One pointer event in stage coordinates. */
  const stagePointOf = (event: ReactPointerEvent<HTMLDivElement>): StagePoint => {
    const rect = event.currentTarget.getBoundingClientRect()
    return { x: event.clientX - rect.left, y: event.clientY - rect.top }
  }

  /**
   * Apply a pointer update to any in-flight measurement, endpoint resize, or
   * whole-line move gesture under `currentView`.
   */
  const applyDragAt = useCallback((interaction: AutoScrollInteraction, point: StagePoint, currentView: ViewTransform): void => {
    const current = imageRef.current
    if (current === null)
      return
    const edgePoint = stageToEdge(currentView, point)
    if (interaction.mode === 'measure') {
      const snapped = snapToEdge(edgePoint, current)
      const edge = interaction.kind === 'axis'
        ? constrainAxis(interaction.a, snapped)
        : snapped
      interaction.b = edge
      setDraft({ kind: interaction.kind, a: interaction.a, b: edge })
    }
    else if (interaction.mode === 'resize') {
      if (interaction.kind === 'rect') {
        const nextCorner = resizeRectCorner(interaction.fixed, interaction.originMoving, edgePoint, current)
        const nextRect = coveredRect(interaction.fixed, nextCorner)
        setAnnotations(previous => previous.map((annotation) => {
          if (annotation.id !== interaction.annotationId)
            return annotation
          return {
            ...annotation,
            a: { x: nextRect.left, y: nextRect.top },
            b: { x: nextRect.right, y: nextRect.bottom },
          }
        }))
      }
      else {
        const nextEnd = resizeSegmentEndpoint(interaction.fixed, interaction.originMoving, edgePoint, current)
        setAnnotations(previous => previous.map((annotation) => {
          if (annotation.id !== interaction.annotationId)
            return annotation
          return interaction.handle === 'a'
            ? { ...annotation, a: nextEnd }
            : { ...annotation, b: nextEnd }
        }))
      }
    }
    else {
      const delta = {
        x: edgePoint.x - interaction.startEdge.x,
        y: edgePoint.y - interaction.startEdge.y,
      }
      const moved = translateSegment(interaction.originA, interaction.originB, delta, current)
      setAnnotations(previous => previous.map(annotation => (
        annotation.id === interaction.annotationId
          ? { ...annotation, a: moved.a, b: moved.b }
          : annotation
      )))
    }
    const pixel = pixelUnderStage(currentView, point, current)
    setHover(previous => (
      previous?.x === pixel?.x && previous?.y === pixel?.y
        ? previous
        : pixel
    ))
  }, [])

  /**
   * One frame of edge auto-scroll while dragging. Stops automatically when the
   * pointer leaves the edge band or `clampTransform` reaches overscroll.
   */
  const autoScrollTick = useCallback((): void => {
    autoScrollRef.current = null
    const interaction = interactionRef.current
    const current = imageRef.current
    const stage = stageRef.current
    const point = gesturePointRef.current
    if (interaction === null || interaction.mode === 'pan' || current === null || stage === null || point === null)
      return
    const size = stageSizeOf(stage)
    const delta = autoScrollDelta(point, size)
    if (delta.x === 0 && delta.y === 0)
      return
    const next = clampTransform({
      scale: viewRef.current.scale,
      tx: viewRef.current.tx + delta.x,
      ty: viewRef.current.ty + delta.y,
    }, current, size)
    if (next.tx === viewRef.current.tx && next.ty === viewRef.current.ty)
      return
    viewRef.current = next
    fitRef.current = false
    setFitted(false)
    setView(next)
    applyDragAt(interaction, point, next)
    autoScrollRef.current = requestAnimationFrame(autoScrollTick)
  }, [applyDragAt])

  /** Start auto-scrolling when the pointer is in an edge band. */
  const updateAutoScroll = useCallback((point: StagePoint): void => {
    if (autoScrollRef.current !== null)
      return
    const delta = autoScrollDelta(point, stageSizeOf(stageRef.current))
    if (delta.x === 0 && delta.y === 0)
      return
    if (typeof requestAnimationFrame !== 'function')
      return
    autoScrollRef.current = requestAnimationFrame(autoScrollTick)
  }, [autoScrollTick])

  /**
   * Find the nearest endpoint or corner handle dot within {@link HIT_RADIUS} CSS px.
   * Handles take precedence over line/rectangle borders so dragging a handle is
   * always easy to grab.
   */
  const handleTargetAt = (point: StagePoint): {
    annotation: Annotation
    handle: HandleKey
    fixed: EdgePoint
    originMoving: EdgePoint
  } | null => {
    if (image === null)
      return null
    let hit: {
      annotation: Annotation
      handle: HandleKey
      fixed: EdgePoint
      originMoving: EdgePoint
    } | null = null
    let nearest = HIT_RADIUS
    for (const annotation of annotations) {
      if (annotation.kind === 'rect') {
        const rect = coveredRect(annotation.a, annotation.b)
        const corners: ReadonlyArray<{ handle: HandleKey, moving: EdgePoint, fixed: EdgePoint }> = [
          {
handle: 'tl',
moving: { x: rect.left, y: rect.top },
fixed: { x: rect.right, y: rect.bottom },
},
          {
handle: 'tr',
moving: { x: rect.right, y: rect.top },
fixed: { x: rect.left, y: rect.bottom },
},
          {
handle: 'bl',
moving: { x: rect.left, y: rect.bottom },
fixed: { x: rect.right, y: rect.top },
},
          {
handle: 'br',
moving: { x: rect.right, y: rect.bottom },
fixed: { x: rect.left, y: rect.top },
},
        ]
        for (const corner of corners) {
          const stageCorner = edgeToStage(viewRef.current, corner.moving)
          const dist = Math.hypot(point.x - stageCorner.x, point.y - stageCorner.y)
          if (dist <= nearest) {
            nearest = dist
            hit = {
annotation,
handle: corner.handle,
fixed: corner.fixed,
originMoving: corner.moving,
}
          }
        }
        continue
      }
      for (const endpoint of ['a', 'b'] as const) {
        const moving = annotation[endpoint]
        const fixed = endpoint === 'a'
? annotation.b
: annotation.a
        const stageEnd = edgeToStage(viewRef.current, moving)
        const dist = Math.hypot(point.x - stageEnd.x, point.y - stageEnd.y)
        if (dist <= nearest) {
          nearest = dist
          hit = {
annotation,
handle: endpoint,
fixed,
originMoving: moving,
}
        }
      }
    }
    return hit
  }

  /**
   * Find the measurement segment or rectangle hit by a stage point (used by
   * both the eraser and the select-and-move tool). Direct line/border hits
   * within {@link HIT_RADIUS} CSS px take precedence; otherwise clicking
   * anywhere inside a rectangle hits that rectangle (smallest area wins if
   * nested).
   */
  const segmentTargetAt = (point: StagePoint): Annotation | null => {
    if (image === null)
      return null
    let target: Annotation | null = null
    let nearest = HIT_RADIUS
    let insideTarget: Annotation | null = null
    let insideArea = Number.POSITIVE_INFINITY
    for (const annotation of annotations) {
      if (annotation.kind === 'rect') {
        const rect = coveredRect(annotation.a, annotation.b)
        const topLeft = edgeToStage(viewRef.current, { x: rect.left, y: rect.top })
        const bottomRight = edgeToStage(viewRef.current, { x: rect.right, y: rect.bottom })
        const distance = distanceToRectBorder(point, topLeft, bottomRight)
        if (distance <= nearest) {
          nearest = distance
          target = annotation
        }
        if (
          point.x >= topLeft.x
          && point.x <= bottomRight.x
          && point.y >= topLeft.y
          && point.y <= bottomRight.y
        ) {
          const area = rect.width * rect.height
          if (area <= insideArea) {
            insideArea = area
            insideTarget = annotation
          }
        }
        continue
      }
      const distance = distanceToSegment(
        point,
        edgeToStage(viewRef.current, annotation.a),
        edgeToStage(viewRef.current, annotation.b),
      )
      if (distance <= nearest) {
        nearest = distance
        target = annotation
      }
    }
    return target ?? insideTarget
  }

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const current = imageRef.current
    if (current === null)
      return
    if (event.button !== 0 && event.button !== 1 && event.button !== 2)
      return
    stopAutoScroll()
    gesturePointRef.current = null
    // A fresh gesture starts with no pending menu suppression. A plain right
    // click must always reach the platform menu (desktop hosts put copy /
    // image actions there), so the right button is NOT prevented here.
    suppressMenuRef.current = false
    if (event.button === 2) {
      event.currentTarget.setPointerCapture?.(event.pointerId)
      interactionRef.current = {
        mode: 'pan',
        pointerId: event.pointerId,
        start: stagePointOf(event),
        view: viewRef.current,
        button: 'right',
        moved: false,
      }
      return
    }
    if (event.button === 1) {
      // The middle button always pans, whatever tool is selected.
      event.preventDefault()
      event.currentTarget.setPointerCapture?.(event.pointerId)
      interactionRef.current = {
        mode: 'pan',
        pointerId: event.pointerId,
        start: stagePointOf(event),
        view: viewRef.current,
        button: 'middle',
        moved: true,
      }
      setPanning(true)
      return
    }
    const point = stagePointOf(event)
    if (activeTool === 'erase') {
      event.preventDefault()
      const target = segmentTargetAt(point)
      if (target !== null) {
        setAnnotations(previous => previous.filter(annotation => annotation.id !== target.id))
        setEraseHover(null)
        if (selectHover === target.id)
          setSelectHover(null)
      }
      return
    }
    event.preventDefault()
    if (activeTool === 'pan') {
      event.currentTarget.setPointerCapture?.(event.pointerId)
      interactionRef.current = {
        mode: 'pan',
        pointerId: event.pointerId,
        start: point,
        view: viewRef.current,
        button: 'left',
        moved: true,
      }
      setPanning(true)
      return
    }
    // Endpoint/corner handles can be dragged to resize an existing measurement
    // in select, single-axis, two-axis, or rectangle mode without switching tools.
    const handleHit = handleTargetAt(point)
    if (handleHit !== null) {
      const { annotation, handle, fixed, originMoving } = handleHit
      if (activeTool === 'select')
        setSelectHover(annotation.id)
      setHoverAction(resizeCursorFor(annotation, handle))
      event.currentTarget.setPointerCapture?.(event.pointerId)
      interactionRef.current = {
        mode: 'resize',
        pointerId: event.pointerId,
        annotationId: annotation.id,
        kind: annotation.kind,
        handle,
        fixed,
        originMoving,
      }
      gesturePointRef.current = point
      return
    }
    if (activeTool === 'select') {
      const segHit = segmentTargetAt(point)
      if (segHit === null) {
        setSelectHover(null)
        return
      }
      setSelectHover(segHit.id)
      setHoverAction('move')
      event.currentTarget.setPointerCapture?.(event.pointerId)
      interactionRef.current = {
        mode: 'move',
        pointerId: event.pointerId,
        annotationId: segHit.id,
        startEdge: stageToEdge(viewRef.current, point),
        originA: segHit.a,
        originB: segHit.b,
      }
      gesturePointRef.current = point
      return
    }
    const edge = stageToEdge(viewRef.current, point)
    // A measurement starts on the image, not on the padding/overscroll blank.
    if (edge.x < 0 || edge.y < 0 || edge.x > current.width || edge.y > current.height)
      return
    event.currentTarget.setPointerCapture?.(event.pointerId)
    const snapped = snapToEdge(edge, current)
    interactionRef.current = {
      mode: 'measure',
      pointerId: event.pointerId,
      kind: activeTool,
      a: snapped,
      b: snapped,
    }
    gesturePointRef.current = point
    setDraft({ kind: activeTool, a: snapped, b: snapped })
  }

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const current = imageRef.current
    if (current === null)
      return
    const point = stagePointOf(event)
    const interaction = interactionRef.current
    if (interaction === null) {
      if (measureToolsEnabled) {
        const pixel = pixelUnderStage(viewRef.current, point, current)
        setHover(previous => (
          previous?.x === pixel?.x && previous?.y === pixel?.y
            ? previous
            : pixel
        ))
        if (activeTool === 'erase') {
          setEraseHover(segmentTargetAt(point)?.id ?? null)
          setSelectHover(null)
          setHoverAction(null)
        }
        else if (activeTool === 'select' || activeTool === 'axis' || activeTool === 'distance' || activeTool === 'rect') {
          setEraseHover(null)
          const handleHit = handleTargetAt(point)
          if (handleHit !== null) {
            setSelectHover(activeTool === 'select'
? handleHit.annotation.id
: null)
            setHoverAction(resizeCursorFor(handleHit.annotation, handleHit.handle))
          }
          else if (activeTool === 'select') {
            const segHit = segmentTargetAt(point)
            setSelectHover(segHit?.id ?? null)
            setHoverAction(segHit !== null
? 'move'
: null)
          }
          else {
            setSelectHover(null)
            setHoverAction(null)
          }
        }
        else {
          setEraseHover(null)
          setSelectHover(null)
          setHoverAction(null)
        }
      }
      return
    }
    if (interaction.pointerId !== event.pointerId)
      return
    if (interaction.mode === 'pan') {
      if (interaction.button === 'right' && !interaction.moved) {
        // Below the threshold this is still a "right click": leave the view
        // alone so the menu action never nudges the picture.
        const travel = Math.hypot(point.x - interaction.start.x, point.y - interaction.start.y)
        if (travel < RIGHT_DRAG_THRESHOLD)
          return
        interaction.moved = true
        suppressMenuRef.current = true
        setPanning(true)
        setRightPanning(true)
        // A right-drag is a pan, not a menu gesture: dismiss a menu left open
        // by an earlier right click (the host ignores right-button downs).
        menus?.close?.()
      }
      commitView({
        scale: interaction.view.scale,
        tx: interaction.view.tx + (point.x - interaction.start.x),
        ty: interaction.view.ty + (point.y - interaction.start.y),
      }, false)
      return
    }
    gesturePointRef.current = point
    applyDragAt(interaction, point, viewRef.current)
    updateAutoScroll(point)
  }

  /** End a gesture; `commit` turns a measurement into a persistent annotation. */
  const endInteraction = (event: ReactPointerEvent<HTMLDivElement>, commit: boolean): void => {
    const interaction = interactionRef.current
    if (interaction === null || interaction.pointerId !== event.pointerId)
      return
    interactionRef.current = null
    stopAutoScroll()
    gesturePointRef.current = null
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
    if (interaction.mode === 'pan') {
      setPanning(false)
      setRightPanning(false)
      return
    }
    if (interaction.mode === 'resize' || interaction.mode === 'move') {
      if (!commit) {
        setSelectHover(null)
        setHoverAction(null)
      }
      else if (activeTool === 'select') {
        const point = stagePointOf(event)
        const handleHit = handleTargetAt(point)
        if (handleHit !== null) {
          setSelectHover(handleHit.annotation.id)
          setHoverAction(resizeCursorFor(handleHit.annotation, handleHit.handle))
        }
        else {
          const segHit = segmentTargetAt(point)
          setSelectHover(segHit?.id ?? null)
          setHoverAction(segHit !== null
? 'move'
: null)
        }
      }
      return
    }
    setDraft(null)
    if (!commit)
      return
    if (interaction.kind === 'rect') {
      const rect = coveredRect(interaction.a, interaction.b)
      if (rect.width <= 0 || rect.height <= 0)
        return
      const id = nextIdRef.current + 1
      nextIdRef.current = id
      setAnnotations(previous => [
        ...previous,
        {
          id,
          kind: 'rect',
          a: { x: rect.left, y: rect.top },
          b: { x: rect.right, y: rect.bottom },
        },
      ])
      return
    }
    if (interaction.a.x === interaction.b.x && interaction.a.y === interaction.b.y)
      return
    const id = nextIdRef.current + 1
    nextIdRef.current = id
    setAnnotations(previous => [
      ...previous,
      {
        id,
        kind: interaction.kind,
        a: interaction.a,
        b: interaction.b,
      },
    ])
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
    if (menus === undefined || mediaUrl === undefined)
      return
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
      setEraseHover(null)
      setSelectHover(null)
      setHoverAction(null)
    }
  }

  /** The zoom buttons and tools are inert until the bitmap reports a size. */
  const ready = image !== null && !failed
  const zoomLabel = formatZoom(view.scale)

  // Measure the three capsules' real widths so the zoom pill pins at exactly
  // 10 px from the closer edge and only lifts to the upper row once both left
  // and right gaps reach 10 px — regardless of image dimension digits.
  const measureToolbarLayout = useCallback((): void => {
    if (!measureToolsEnabled) {
      setToolbarLayout(previous => (previous === 'centered'
        ? previous
        : 'centered'))
      return
    }
    const toolbar = toolbarRef.current
    const infoEl = infoPillRef.current
    const zoomEl = zoomPillRef.current
    const toolsEl = toolsPillRef.current
    if (toolbar === null || infoEl === null || zoomEl === null || toolsEl === null)
      return
    const innerW = toolbar.clientWidth
    const infoW = Math.max(infoEl.offsetWidth, infoEl.scrollWidth)
    const zoomW = Math.max(zoomEl.offsetWidth, zoomEl.scrollWidth)
    const toolsW = Math.max(toolsEl.offsetWidth, toolsEl.scrollWidth)
    if (innerW <= 0 || zoomW <= 0)
      return

    let next: ToolbarLayout
    const centeredRightGap = (innerW - zoomW) / 2 - toolsW
    const centeredLeftGap = (innerW - zoomW) / 2 - infoW
    if (centeredLeftGap >= TOOLBAR_MIN_GAP && centeredRightGap >= TOOLBAR_MIN_GAP) {
      next = 'centered'
    }
    else if (infoW + zoomW + toolsW + TOOLBAR_MIN_GAP * 2 <= innerW) {
      next = centeredRightGap < centeredLeftGap
? 'pinned-right'
: 'pinned-left'
    }
    else {
      next = 'stacked'
    }
    setToolbarLayout(previous => (previous === next
      ? previous
      : next))
  }, [measureToolsEnabled])

  useLayoutEffect(() => {
    measureToolbarLayout()
    const toolbar = toolbarRef.current
    if (toolbar === null || typeof ResizeObserver !== 'function')
      return
    const observer = new ResizeObserver(measureToolbarLayout)
    observer.observe(toolbar)
    if (infoPillRef.current !== null)
      observer.observe(infoPillRef.current)
    if (zoomPillRef.current !== null)
      observer.observe(zoomPillRef.current)
    if (toolsPillRef.current !== null)
      observer.observe(toolsPillRef.current)
    return () => { observer.disconnect() }
  }, [
measureToolbarLayout,
image,
ready,
zoomLabel,
])

  const anchorZoomMenu = (): void => {
    const rect = zoomTriggerRef.current?.getBoundingClientRect()
    setZoomMenuPoint(rect === undefined
      ? undefined
      : { x: rect.left, y: rect.top })
  }

  const zoomMenuItems: readonly MenuEntry[] = [
    {
id: 'fit',
label: t('imageFit'),
},
    { type: 'separator', id: 'zoom-presets-sep' },
    ...ZOOM_PRESETS.map(scale => ({
      id: String(scale),
      label: `${scale * 100}%`,
    })),
  ]

  const activeZoomMenuId = fitted
    ? 'fit'
    : ZOOM_PRESETS.find(scale => Math.abs(view.scale - scale) < 1e-4)?.toString()
  const displayWidth = image === null
    ? 0
    : image.width * view.scale
  const displayHeight = image === null
    ? 0
    : image.height * view.scale

  /**
   * Draw one measurement (committed or draft). The SVG geometry is in IMAGE
   * edge coordinates inside the bitmap's scaled container so lines can never
   * drift off pixel borders; labels sit in screen space at the mapped points.
   */
  const renderMeasurement = (
    measurement: Draft,
    key: number,
    isDraft: boolean,
    highlighted = false,
  ): {
    key: number
    shapes: ReactNode
    labels: ReactNode[]
  } | null => {
    if (image === null)
      return null
    const { a, b } = measurement
    const handleRadius = HANDLE_RADIUS / view.scale
    if (measurement.kind === 'rect') {
      const rect = coveredRect(a, b)
      if (rect.width <= 0 || rect.height <= 0)
        return null
      const topLeftEdge: EdgePoint = { x: rect.left, y: rect.top }
      const bottomRightEdge: EdgePoint = { x: rect.right, y: rect.bottom }
      const topLeft = edgeToStage(view, topLeftEdge)
      const bottomRight = edgeToStage(view, bottomRightEdge)
      const topLeftPixel = endpointPixel(topLeftEdge, bottomRightEdge, image)
      const bottomRightPixel = endpointPixel(bottomRightEdge, topLeftEdge, image)
      const labelLayout = layoutRectLabels(
        topLeft,
        bottomRight,
        `${rect.width} px`,
        `${rect.height} px`,
        `(${topLeftPixel.x},${topLeftPixel.y})`,
        `(${bottomRightPixel.x},${bottomRightPixel.y})`,
        { handleRadius: HANDLE_RADIUS },
      )
      const shapes = (
        <g
          key={`shape-${key}`}
          strokeWidth={highlighted
            ? HIGHLIGHT_STROKE / view.scale
            : undefined}
          strokeDasharray={isDraft
            ? `${4 / view.scale} ${3 / view.scale}`
            : undefined}
        >
          <rect
            className={isDraft ? css.imageDraftRect : css.imageRect}
            x={rect.left}
            y={rect.top}
            width={rect.width}
            height={rect.height}
          />
          <circle className={css.imageHandle} data-handle="tl" shapeRendering="geometricPrecision" cx={rect.left} cy={rect.top} r={handleRadius} />
          <circle className={css.imageHandle} data-handle="tr" shapeRendering="geometricPrecision" cx={rect.right} cy={rect.top} r={handleRadius} />
          <circle className={css.imageHandle} data-handle="bl" shapeRendering="geometricPrecision" cx={rect.left} cy={rect.bottom} r={handleRadius} />
          <circle className={css.imageHandle} data-handle="br" shapeRendering="geometricPrecision" cx={rect.right} cy={rect.bottom} r={handleRadius} />
        </g>
      )
      const labels: ReactNode[] = [
        <MeasureLabel
          key={`width-${key}`}
          kind="result"
          centerX={labelLayout.width.centerX}
          centerY={labelLayout.width.centerY}
          text={labelLayout.width.text}
        />,
        <MeasureLabel
          key={`height-${key}`}
          kind="result"
          centerX={labelLayout.height.centerX}
          centerY={labelLayout.height.centerY}
          text={labelLayout.height.text}
        />,
        <MeasureLabel
          key={`tl-${key}`}
          kind="point"
          centerX={labelLayout.topLeft.centerX}
          centerY={labelLayout.topLeft.centerY}
          text={labelLayout.topLeft.text}
        />,
        <MeasureLabel
          key={`br-${key}`}
          kind="point"
          centerX={labelLayout.bottomRight.centerX}
          centerY={labelLayout.bottomRight.centerY}
          text={labelLayout.bottomRight.text}
        />,
      ]
      return { key, shapes, labels }
    }
    const start = edgeToStage(view, a)
    const end = edgeToStage(view, b)
    const startPixel = endpointPixel(a, b, image)
    const endPixel = endpointPixel(b, a, image)
    const lineClass = isDraft ? css.imageDraftLine : css.imageLine
    const distance = distanceOf(a, b)
    // A calibration tick is exactly one image pixel long: 0.5 px on each side
    // of the measured border, perpendicular to the measured segment.
    const iux = distance.length === 0
      ? 1
      : distance.dx / distance.length
    const iuy = distance.length === 0
      ? 0
      : distance.dy / distance.length
    const inx = -iuy
    const iny = iux
    const labelLayout = layoutMeasurementLabels(
      start,
      end,
      `${formatLength(distance.length)} px`,
      `(${startPixel.x},${startPixel.y})`,
      `(${endPixel.x},${endPixel.y})`,
      {
        handleRadius: HANDLE_RADIUS,
        tickHalfLength: 0.5 * view.scale,
      },
    )
    const shapes = (
      <g
        key={`shape-${key}`}
        strokeWidth={highlighted
          ? HIGHLIGHT_STROKE / view.scale
          : undefined}
        strokeDasharray={isDraft
          ? `${4 / view.scale} ${3 / view.scale}`
          : undefined}
      >
        <line className={lineClass} x1={a.x} y1={a.y} x2={b.x} y2={b.y} />
        <line
          className={lineClass}
          x1={a.x - inx * 0.5}
          y1={a.y - iny * 0.5}
          x2={a.x + inx * 0.5}
          y2={a.y + iny * 0.5}
        />
        <line
          className={lineClass}
          x1={b.x - inx * 0.5}
          y1={b.y - iny * 0.5}
          x2={b.x + inx * 0.5}
          y2={b.y + iny * 0.5}
        />
        <circle className={css.imageHandle} data-handle="a" shapeRendering="geometricPrecision" cx={a.x} cy={a.y} r={handleRadius} />
        <circle className={css.imageHandle} data-handle="b" shapeRendering="geometricPrecision" cx={b.x} cy={b.y} r={handleRadius} />
      </g>
    )
    const labels: ReactNode[] = [
      <MeasureLabel
        key={`result-${key}`}
        kind="result"
        centerX={labelLayout.result.centerX}
        centerY={labelLayout.result.centerY}
        text={labelLayout.result.text}
      />,
      <MeasureLabel
        key={`start-${key}`}
        kind="point"
        centerX={labelLayout.start.centerX}
        centerY={labelLayout.start.centerY}
        text={labelLayout.start.text}
      />,
      <MeasureLabel
        key={`end-${key}`}
        kind="point"
        centerX={labelLayout.end.centerX}
        centerY={labelLayout.end.centerY}
        text={labelLayout.end.text}
      />,
    ]
    return { key, shapes, labels }
  }

  const rendered = measureToolsEnabled
    ? [
        ...annotations.map(annotation => renderMeasurement(
          annotation,
          annotation.id,
          false,
          (activeTool === 'erase' && eraseHover === annotation.id)
          || (activeTool === 'select' && selectHover === annotation.id),
        )),
        ...(draft === null
          ? []
          : [
renderMeasurement(draft, -1, true),
]),
      ].filter((entry): entry is NonNullable<typeof entry> => entry !== null)
    : []

  const geometry = !measureToolsEnabled || image === null || rendered.length === 0
    ? null
    : (
        <svg
          className={css.imageGeometry}
          viewBox={`0 0 ${image.width} ${image.height}`}
          preserveAspectRatio="none"
          shapeRendering="crispEdges"
          // Compensate for the ancestor CSS scale so strokes stay 3 CSS px.
          strokeWidth={3 / view.scale}
          aria-hidden="true"
        >
          {rendered.map(entry => <g key={entry.key}>{entry.shapes}</g>)}
        </svg>
      )

  const selectTool = (next: Tool): void => {
    setTool(next)
    setEraseHover(null)
    setSelectHover(null)
    setHoverAction(null)
  }

  return (
    <div className={css.imageViewer}>
      <div
        ref={toolbarRef}
        className={css.imageToolbar}
        data-measure-tools={measureToolsEnabled ? 'true' : undefined}
        data-layout={measureToolsEnabled ? toolbarLayout : 'centered'}
      >
        {measureToolsEnabled && (
          <div
            ref={infoPillRef}
            className={`${css.imageInfoPill} ${css.imageToolbarInfo}`}
            data-image-info=""
            data-disabled={!ready
? 'true'
: undefined}
          >
            <span className={css.imageInfoPart}>
              {ready && image !== null
                ? `${image.width} × ${image.height} px`
                : '— × — px'}
            </span>
            <span className={css.imageInfoDivider} aria-hidden="true" />
            <span className={`${css.imageInfoPart} ${css.imageInfoCoord}`} data-image-coord="">
              <span
                className={css.imageInfoCoordAxis}
                data-sizer={ready && image !== null
                  ? '0'.repeat(String(Math.max(0, image.width - 1)).length)
                  : '0'}
              >
                <span className={css.imageInfoCoordValue}>
                  {ready && hover !== null
                    ? hover.x
                    : '—'}
                </span>
              </span>
              <span>, </span>
              <span
                className={css.imageInfoCoordAxis}
                data-sizer={ready && image !== null
                  ? '0'.repeat(String(Math.max(0, image.height - 1)).length)
                  : '0'}
              >
                <span className={css.imageInfoCoordValue}>
                  {ready && hover !== null
                    ? hover.y
                    : '—'}
                </span>
              </span>
            </span>
          </div>
        )}
        <div ref={zoomPillRef} className={`${css.imageToolGroup} ${css.imageToolbarZoom}`}>
          <button
            type="button"
            className={css.imageToolButton}
            aria-label={t('mermaidZoomOut')}
            disabled={!ready}
            onClick={() => { zoomBy(1 / 1.25) }}
          >
            <IconMinusOutline16 size={14} />
          </button>
          <button
            ref={zoomTriggerRef}
            type="button"
            className={`${css.imageToolButton} ${css.imageZoomValue}`}
            aria-label={t('imageZoomLevel')}
            aria-haspopup="menu"
            aria-expanded={zoomMenuOpen && ready}
            disabled={!ready}
            onClick={() => {
              anchorZoomMenu()
              setZoomMenuOpen(open => !open)
            }}
            onKeyDown={(event) => {
              if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
                event.preventDefault()
                anchorZoomMenu()
                setZoomMenuOpen(true)
              }
            }}
          >
            <span>{ready ? zoomLabel : '—'}</span>
            <IconChevronDownOutlineRegular size={12} aria-hidden="true" />
          </button>
          {zoomMenuOpen && ready && (
            <Menu
              open
              side="top"
              align="start"
              portal
              compact
              autoFocus
              listClassName={css.imageZoomMenu}
              anchorPoint={zoomMenuPoint}
              anchor={<span />}
              items={zoomMenuItems}
              selectedId={activeZoomMenuId}
              onClose={() => { setZoomMenuOpen(false) }}
              onSelect={(id) => {
                setZoomMenuOpen(false)
                zoomTriggerRef.current?.focus()
                if (id === 'fit') {
                  fitImage()
                  return
                }
                const scale = Number(id)
                if (Number.isFinite(scale) && scale > 0)
                  zoomTo(scale)
              }}
            />
          )}
          <button
            type="button"
            className={css.imageToolButton}
            aria-label={t('mermaidZoomIn')}
            disabled={!ready}
            onClick={() => { zoomBy(1.25) }}
          >
            <IconPlusOutlineRegular size={14} />
          </button>
        </div>
        {measureToolsEnabled && (
          <div ref={toolsPillRef} className={`${css.imageToolGroup} ${css.imageToolbarTools}`}>
            <Tooltip label={t('imageToolPan')} side="top" portal>
              <button
                type="button"
                className={css.imageToolButton}
                data-edge="start"
                aria-label={t('imageToolPan')}
                aria-pressed={activeTool === 'pan' || rightPanning}
                disabled={!ready}
                onClick={() => { selectTool('pan') }}
              >
                <IconHandOutline16 size={14} />
              </button>
            </Tooltip>
            <Tooltip label={t('imageToolSelect')} side="top" portal>
              <button
                type="button"
                className={css.imageToolButton}
                aria-label={t('imageToolSelect')}
                aria-pressed={activeTool === 'select' && !rightPanning}
                disabled={!ready}
                onClick={() => { selectTool('select') }}
              >
                <IconSelectOutline16 size={14} />
              </button>
            </Tooltip>
            <Tooltip label={t('imageToolAxis')} side="top" portal>
              <button
                type="button"
                className={css.imageToolButton}
                aria-label={t('imageToolAxis')}
                aria-pressed={activeTool === 'axis' && !rightPanning}
                disabled={!ready}
                onClick={() => { selectTool('axis') }}
              >
                <IconMeasureAxisOutline16 size={14} />
              </button>
            </Tooltip>
            <Tooltip label={t('imageToolDistance')} side="top" portal>
              <button
                type="button"
                className={css.imageToolButton}
                aria-label={t('imageToolDistance')}
                aria-pressed={activeTool === 'distance' && !rightPanning}
                disabled={!ready}
                onClick={() => { selectTool('distance') }}
              >
                <IconMeasureLineOutline16 size={14} />
              </button>
            </Tooltip>
            <Tooltip label={t('imageToolRect')} side="top" portal>
              <button
                type="button"
                className={css.imageToolButton}
                aria-label={t('imageToolRect')}
                aria-pressed={activeTool === 'rect' && !rightPanning}
                disabled={!ready}
                onClick={() => { selectTool('rect') }}
              >
                <IconMeasureAreaOutline16 size={14} />
              </button>
            </Tooltip>
            <Tooltip label={t('imageToolErase')} side="top" portal>
              <button
                type="button"
                className={css.imageToolButton}
                aria-label={t('imageToolErase')}
                aria-pressed={activeTool === 'erase' && !rightPanning}
                disabled={!ready}
                onClick={() => { selectTool('erase') }}
              >
                <IconEraseOutline16 size={14} />
              </button>
            </Tooltip>
            <Tooltip label={t('imageClearMeasurements')} side="top" portal>
              <button
                type="button"
                className={css.imageToolButton}
                data-edge="end"
                aria-label={t('imageClearMeasurements')}
                disabled={annotations.length === 0}
                onClick={() => {
                  setAnnotations([])
                  setEraseHover(null)
                  setSelectHover(null)
                  setHoverAction(null)
                }}
              >
                <IconTrashOutlineRegular size={14} />
              </button>
            </Tooltip>
          </div>
        )}
      </div>
      <div
        ref={stageRef}
        className={css.imageStage}
        data-tool={activeTool}
        data-panning={panning ? 'true' : undefined}
        data-erase-hover={eraseHover !== null
? 'true'
: undefined}
        data-hover-action={hoverAction ?? undefined}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={(event) => { endInteraction(event, true) }}
        onPointerCancel={(event) => { endInteraction(event, false) }}
        onPointerLeave={onPointerLeave}
        onContextMenu={onContextMenu}
      >
        {image !== null && (() => {
          const tile = checkerTileSize(view.scale)
          return (
            <div
              className={css.imageFrame}
              data-image-frame=""
              style={{
                left: view.tx,
                top: view.ty,
                width: displayWidth,
                height: displayHeight,
                ...(tile === null
                  ? {}
                  : { backgroundSize: `${tile}px ${tile}px` }),
              }}
            />
          )
        })()}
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
                opacity: image === null
                  ? 0
                  : 1,
                imageRendering: view.scale >= 1
                  ? 'pixelated'
                  : 'auto',
              }}
              onLoad={onImageLoad}
              onError={() => {
                imageRef.current = null
                setImage(null)
                setFailed(true)
                setZoomMenuOpen(false)
              }}
              onDragStart={(event) => { event.preventDefault() }}
            />
          )}
          {geometry}
        </div>
        {image !== null && view.scale > PIXEL_GRID_MIN_SCALE && (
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
        {measureToolsEnabled && image !== null && rendered.length > 0 && (
          <div className={css.imageLabels}>
            {rendered.flatMap(entry => entry.labels)}
          </div>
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
    </div>
  )
}
