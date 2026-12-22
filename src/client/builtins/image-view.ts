/**
 * Geometry behind the built-in image viewer.
 *
 * The viewer works in three coordinate spaces:
 *
 * - **image edge** — origin at the image's top-left corner, one unit per pixel
 *   BORDER (`0 … width`, `0 … height`).
 * - **image pixel** — origin at the image's top-left corner, one unit per pixel
 *   CELL (`0 … width - 1`, `0 … height - 1`).
 * - **stage** — CSS pixels relative to the stage's top-left corner. The view
 *   renders `stage = origin + imageEdge × scale`.
 *
 * Pure (no React, no DOM) so every rule here is unit-testable.
 */

/** One pixel-border coordinate in image space (`0 … width`, `0 … height`). */
export interface EdgePoint {
  x: number
  y: number
}

/** One 0-based pixel cell coordinate (`0 … width - 1`, `0 … height - 1`). */
export interface PixelPoint {
  x: number
  y: number
}

/** The image's natural size in pixels. */
export interface ImageSize {
  width: number
  height: number
}

/** A stage's content size in CSS pixels. */
export interface StageSize {
  width: number
  height: number
}

/** One point in stage coordinates. */
export interface StagePoint {
  x: number
  y: number
}

/** Zoom + pan state: `stage = origin + imageEdge × scale`. */
export interface ViewTransform {
  /** CSS pixels per image pixel. */
  scale: number
  /** Stage x of the image's left edge. */
  tx: number
  /** Stage y of the image's top edge. */
  ty: number
}

/** The geometric length of a measured segment, in pixels. */
export interface DistanceMeasurement {
  /** Horizontal edge difference (`b.x - a.x`). */
  dx: number
  /** Vertical edge difference (`b.y - a.y`). */
  dy: number
  /** Euclidean length. */
  length: number
}

/** A normalized axis-aligned pixel rectangle in image edge coordinates. */
export interface CoveredRect {
  left: number
  top: number
  right: number
  bottom: number
  width: number
  height: number
}

/** Smallest zoom (0.1%); below it a large document would lose its frame. */
export const MIN_SCALE = 0.001

/** Largest zoom (3200%), Photoshop's own ceiling. */
export const MAX_SCALE = 32

/**
 * The zoom above which the pixel grid appears (> 800%). Below 800% a 1 px
 * grid line crowds the artwork; above it each pixel cell is > 8 CSS px wide.
 */
export const PIXEL_GRID_MIN_SCALE = 8

/** Target CSS px size of one transparency checkerboard square (PS Medium = 8 px). */
export const CHECKER_TARGET_PX = 8

/**
 * Compute the 2×2 checkerboard tile size (in CSS px) when zoomed past the
 * pixel-grid threshold, choosing an integer N×N subdivision per image pixel
 * (`N = max(1, round(scale / 8))`) so every pixel boundary lands cleanly on a
 * checker edge with zero moiré while keeping each square close to 8 CSS px.
 * Returns `null` when the pixel grid is hidden (caller keeps fixed 16 px tile).
 * @param scale - CSS pixels per image pixel.
 * @returns the CSS `background-size` tile dimension, or `null`.
 */
export function checkerTileSize(scale: number): number | null {
  if (scale <= PIXEL_GRID_MIN_SCALE)
    return null
  const perPixel = Math.max(1, Math.round(scale / CHECKER_TARGET_PX))
  return (scale / perPixel) * 2
}

/** Breathing room around a fitted image, in CSS pixels. */
export const FIT_PADDING = 16

/**
 * How much empty stage a zoomed-in image may be pushed aside by, as a share of
 * the stage's own width/height. A percentage (not a pixel count) keeps the same
 * hand-feel whatever the sidebar's width is: the reader can always push one
 * image edge a quarter of the stage inward, so at most half the stage is blank
 * at a time. Images that fit the stage are still centered; only the axis that
 * overflows gets the allowance.
 */
export const OVERSCROLL_RATIO = 0.25

/** Width of the stage edge band that triggers auto-scroll while drawing, in CSS px. */
export const AUTO_SCROLL_EDGE = 24

/** Top auto-scroll speed at (and past) a stage border, in CSS px per animation frame. */
export const AUTO_SCROLL_MAX_STEP = 12

/** Clamp `value` into `[min, max]` (inclusive). */
export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

/** Whether a size can be laid out (a decoded image may report 0 while loading). */
function hasSize(size: ImageSize | StageSize): boolean {
  return size.width > 0 && size.height > 0
}

/**
 * The transform that shows the whole image, centered and never upscaled past
 * 100% (a 16×16 icon should not open as a blurry 400 px square). An invalid
 * size answers the unmoved identity so the caller can render before decode.
 * @param image - the decoded image size.
 * @param stage - the stage's content size.
 * @returns the fit transform.
 */
export function fitTransform(image: ImageSize, stage: StageSize): ViewTransform {
  if (!hasSize(image) || !hasSize(stage))
    return { scale: 1, tx: 0, ty: 0 }
  const availableWidth = Math.max(1, stage.width - FIT_PADDING * 2)
  const availableHeight = Math.max(1, stage.height - FIT_PADDING * 2)
  const scale = clamp(
    Math.min(1, availableWidth / image.width, availableHeight / image.height),
    MIN_SCALE,
    MAX_SCALE,
  )
  return centerTransform(scale, image, stage)
}

/**
 * Center an image at `scale` inside the stage.
 * @param scale - CSS pixels per image pixel.
 * @param image - the decoded image size.
 * @param stage - the stage's content size.
 * @returns the centered transform.
 */
export function centerTransform(scale: number, image: ImageSize, stage: StageSize): ViewTransform {
  return {
    scale,
    tx: (stage.width - image.width * scale) / 2,
    ty: (stage.height - image.height * scale) / 2,
  }
}

/**
 * Keep the view reachable: an image smaller than the stage is centered (there
 * is nothing to pan), a larger one may be pushed up to {@link OVERSCROLL_RATIO}
 * of the stage inward on each overflowing axis, leaving blank stage there.
 * @param view - the candidate transform.
 * @param image - the decoded image size.
 * @param stage - the stage's content size.
 * @returns the clamped transform (the input object when it already fits).
 */
export function clampTransform(view: ViewTransform, image: ImageSize, stage: StageSize): ViewTransform {
  if (!hasSize(image) || !hasSize(stage))
    return view
  const scaledWidth = image.width * view.scale
  const scaledHeight = image.height * view.scale
  const overscrollX = stage.width * OVERSCROLL_RATIO
  const overscrollY = stage.height * OVERSCROLL_RATIO
  const tx = scaledWidth <= stage.width
    ? (stage.width - scaledWidth) / 2
    : clamp(view.tx, stage.width - scaledWidth - overscrollX, overscrollX)
  const ty = scaledHeight <= stage.height
    ? (stage.height - scaledHeight) / 2
    : clamp(view.ty, stage.height - scaledHeight - overscrollY, overscrollY)
  if (tx === view.tx && ty === view.ty)
    return view
  return { scale: view.scale, tx, ty }
}

/**
 * One axis of the auto-scroll rule: how far the view should pan this frame when
 * the drawing pointer sits near (or past) a stage edge. Speed ramps linearly
 * from 0 at `edge` px inside the stage to `maxStep` at the stage border and
 * stays there outside it.
 */
function autoScrollAxis(position: number, length: number, edge: number, maxStep: number): number {
  if (!(length > 0))
    return 0
  const leftDepth = edge - position
  const rightDepth = position - (length - edge)
  if (leftDepth <= 0 && rightDepth <= 0)
    return 0
  const depth = Math.max(leftDepth, rightDepth)
  const speed = maxStep * clamp(depth / edge, 0, 1)
  return leftDepth >= rightDepth
    ? speed
    : -speed
}

/**
 * The view pan a drawing gesture should get this frame. Both axes are judged
 * independently. The caller still clamps the result, which stops the scroll at
 * the overscroll boundary instead of running forever.
 * @param point - the pointer in stage coordinates (may be outside the stage).
 * @param stage - the stage's content size.
 * @param edge - the trigger band width (default {@link AUTO_SCROLL_EDGE}).
 * @param maxStep - the top speed (default {@link AUTO_SCROLL_MAX_STEP}).
 * @returns the pan delta; `{ x: 0, y: 0 }` means "no scrolling".
 */
export function autoScrollDelta(
  point: StagePoint,
  stage: StageSize,
  edge: number = AUTO_SCROLL_EDGE,
  maxStep: number = AUTO_SCROLL_MAX_STEP,
): StagePoint {
  return {
    x: autoScrollAxis(point.x, stage.width, edge, maxStep),
    y: autoScrollAxis(point.y, stage.height, edge, maxStep),
  }
}

/**
 * Zoom around one stage point, keeping the image point under it stationary.
 * The caller still clamps the result (an edge anchor may be pulled back).
 * @param view - the current transform.
 * @param scale - the requested scale.
 * @param anchor - the stage point that must not move.
 * @returns the anchored transform.
 */
export function zoomAt(view: ViewTransform, scale: number, anchor: StagePoint): ViewTransform {
  if (view.scale <= 0)
    return { scale, tx: 0, ty: 0 }
  const ratio = scale / view.scale
  return {
    scale,
    tx: anchor.x - (anchor.x - view.tx) * ratio,
    ty: anchor.y - (anchor.y - view.ty) * ratio,
  }
}

/**
 * Convert a stage point into image edge coordinates (fractional until snapped).
 * @param view - the current transform.
 * @param point - the stage point.
 * @returns the edge coordinates (may sit outside the image).
 */
export function stageToEdge(view: ViewTransform, point: StagePoint): EdgePoint {
  return {
    x: (point.x - view.tx) / view.scale,
    y: (point.y - view.ty) / view.scale,
  }
}

/**
 * Convert an image edge point back into stage coordinates.
 * @param view - the current transform.
 * @param point - the edge coordinates.
 * @returns the stage point.
 */
export function edgeToStage(view: ViewTransform, point: EdgePoint): StagePoint {
  return {
    x: view.tx + point.x * view.scale,
    y: view.ty + point.y * view.scale,
  }
}

/**
 * Snap a fractional edge point to the nearest pixel border inside the image.
 * 0 is the top/left outer border, `width`/`height` the bottom/right one.
 * @param point - the fractional edge coordinates.
 * @param image - the decoded image size.
 * @returns the snapped edge point.
 */
export function snapToEdge(point: EdgePoint, image: ImageSize): EdgePoint {
  return {
    x: clamp(Math.round(point.x), 0, image.width),
    y: clamp(Math.round(point.y), 0, image.height),
  }
}

/**
 * The pixel cell under a stage point, or `null` when the point is outside the
 * image. Used by the hover coordinate readout.
 * @param view - the current transform.
 * @param point - the stage point.
 * @param image - the decoded image size.
 * @returns the 0-based pixel index.
 */
export function pixelUnderStage(view: ViewTransform, point: StagePoint, image: ImageSize): PixelPoint | null {
  const edge = stageToEdge(view, point)
  if (edge.x < 0 || edge.y < 0 || edge.x >= image.width || edge.y >= image.height)
    return null
  return {
    x: clamp(Math.floor(edge.x), 0, image.width - 1),
    y: clamp(Math.floor(edge.y), 0, image.height - 1),
  }
}

/**
 * Measure one segment between two snapped edge points.
 * @param a - the start edge.
 * @param b - the end edge.
 * @returns dx / dy / Euclidean length.
 */
export function distanceOf(a: EdgePoint, b: EdgePoint): DistanceMeasurement {
  const dx = b.x - a.x
  const dy = b.y - a.y
  return {
dx,
dy,
length: Math.hypot(dx, dy),
}
}

/**
 * Lock one segment to its dominant axis. A single-axis measurement may only be
 * horizontal or vertical: a mostly horizontal drag keeps the start row, a
 * mostly vertical drag keeps the start column. Ties (`|dx| === |dy|`) go
 * horizontal.
 * @param a - the fixed start edge.
 * @param b - the pointer's snapped edge.
 * @returns the end edge, moved onto the dominant axis.
 */
export function constrainAxis(a: EdgePoint, b: EdgePoint): EdgePoint {
  if (Math.abs(b.x - a.x) >= Math.abs(b.y - a.y))
    return { x: b.x, y: a.y }
  return { x: a.x, y: b.y }
}

/**
 * Move one endpoint of an existing segment strictly along its original
 * direction (lengthening or shortening without ever changing orientation or
 * collapsing to zero length).
 * @param fixed - the stationary endpoint in image edge coordinates.
 * @param moving - the endpoint being dragged (defines the original direction).
 * @param pointerEdge - the current pointer position in fractional image edges.
 * @param image - the decoded image size.
 * @returns the new snapped position for `moving`.
 */
export function resizeSegmentEndpoint(
  fixed: EdgePoint,
  moving: EdgePoint,
  pointerEdge: EdgePoint,
  image: ImageSize,
): EdgePoint {
  const dx = moving.x - fixed.x
  const dy = moving.y - fixed.y
  if (dx === 0 && dy === 0)
    return moving
  if (dy === 0) {
    const dir = dx > 0
? 1
: -1
    const raw = clamp(Math.round(pointerEdge.x), 0, image.width)
    const nextX = dir > 0
      ? Math.max(fixed.x + 1, raw)
      : Math.min(fixed.x - 1, raw)
    return {
x: clamp(nextX, 0, image.width),
y: fixed.y,
}
  }
  if (dx === 0) {
    const dir = dy > 0
? 1
: -1
    const raw = clamp(Math.round(pointerEdge.y), 0, image.height)
    const nextY = dir > 0
      ? Math.max(fixed.y + 1, raw)
      : Math.min(fixed.y - 1, raw)
    return {
x: fixed.x,
y: clamp(nextY, 0, image.height),
}
  }
  const length = Math.hypot(dx, dy)
  const ux = dx / length
  const uy = dy / length
  // Maximum ray distance `t` that keeps both coordinates inside the image.
  const maxTx = ux > 0
    ? (image.width - fixed.x) / ux
    : -fixed.x / ux
  const maxTy = uy > 0
    ? (image.height - fixed.y) / uy
    : -fixed.y / uy
  const maxT = Math.min(maxTx, maxTy)
  const projected = (pointerEdge.x - fixed.x) * ux + (pointerEdge.y - fixed.y) * uy
  const t = clamp(projected, 1, Math.max(1, maxT))
  const nextX = clamp(Math.round(fixed.x + t * ux), 0, image.width)
  const nextY = clamp(Math.round(fixed.y + t * uy), 0, image.height)
  if (nextX === fixed.x && nextY === fixed.y)
    return moving
  return { x: nextX, y: nextY }
}

/**
 * Normalize two opposite corners (in snapped image edge coordinates) into a
 * non-inverted rectangle with non-negative `width` and `height`.
 * @param a - one corner in image edge coordinates.
 * @param b - the opposite corner in image edge coordinates.
 * @returns normalized bounds and pixel dimensions.
 */
export function coveredRect(a: EdgePoint, b: EdgePoint): CoveredRect {
  const left = Math.min(a.x, b.x)
  const right = Math.max(a.x, b.x)
  const top = Math.min(a.y, b.y)
  const bottom = Math.max(a.y, b.y)
  return {
    left,
    top,
    right,
    bottom,
    width: right - left,
    height: bottom - top,
  }
}

/**
 * Move one corner of an existing rectangle relative to its stationary opposite
 * corner, snapping to integer pixel borders inside the image while keeping
 * both width and height at least 1 px (mirrors {@link resizeSegmentEndpoint}).
 * @param fixed - the stationary opposite corner in image edge coordinates.
 * @param moving - the corner being dragged (determines which side of `fixed` it stays on).
 * @param pointerEdge - the current pointer position in fractional image edges.
 * @param image - the decoded image size.
 * @returns the new snapped position for `moving`.
 */
export function resizeRectCorner(
  fixed: EdgePoint,
  moving: EdgePoint,
  pointerEdge: EdgePoint,
  image: ImageSize,
): EdgePoint {
  const dirX = moving.x >= fixed.x
? 1
: -1
  const dirY = moving.y >= fixed.y
? 1
: -1
  const rawX = clamp(Math.round(pointerEdge.x), 0, image.width)
  const rawY = clamp(Math.round(pointerEdge.y), 0, image.height)
  const nextX = dirX > 0
    ? Math.max(fixed.x + 1, rawX)
    : Math.min(fixed.x - 1, rawX)
  const nextY = dirY > 0
    ? Math.max(fixed.y + 1, rawY)
    : Math.min(fixed.y - 1, rawY)
  return {
    x: clamp(nextX, 0, image.width),
    y: clamp(nextY, 0, image.height),
  }
}

/**
 * Translate a whole segment by `delta` (in fractional image edges), snapping
 * to integer pixel borders while clamping so both endpoints stay inside the
 * image and the segment keeps its exact `dx` and `dy`.
 * @param a - original start endpoint.
 * @param b - original end endpoint.
 * @param delta - pointer movement in image edges since drag start.
 * @param image - the decoded image size.
 * @returns the translated endpoints.
 */
export function translateSegment(
  a: EdgePoint,
  b: EdgePoint,
  delta: EdgePoint,
  image: ImageSize,
): { a: EdgePoint, b: EdgePoint } {
  const minDx = -Math.min(a.x, b.x)
  const maxDx = image.width - Math.max(a.x, b.x)
  const minDy = -Math.min(a.y, b.y)
  const maxDy = image.height - Math.max(a.y, b.y)
  const shiftX = clamp(Math.round(delta.x), minDx, maxDx)
  const shiftY = clamp(Math.round(delta.y), minDy, maxDy)
  return {
    a: { x: a.x + shiftX, y: a.y + shiftY },
    b: { x: b.x + shiftX, y: b.y + shiftY },
  }
}

/**
 * Distance from a point to a segment, in the segment's own units (the caller
 * passes stage-space points, so the answer is CSS px).
 * @param point - the query point.
 * @param a - the segment's start.
 * @param b - the segment's end.
 * @returns the shortest distance to the segment.
 */
export function distanceToSegment(point: StagePoint, a: StagePoint, b: StagePoint): number {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const lengthSquared = dx * dx + dy * dy
  if (lengthSquared === 0)
    return Math.hypot(point.x - a.x, point.y - a.y)
  const t = clamp(((point.x - a.x) * dx + (point.y - a.y) * dy) / lengthSquared, 0, 1)
  return Math.hypot(point.x - (a.x + t * dx), point.y - (a.y + t * dy))
}

/**
 * Shortest distance from a point to the perimeter of an axis-aligned
 * rectangle, in stage CSS pixels.
 * @param point - the query point.
 * @param topLeft - the rectangle's top-left corner in stage coordinates.
 * @param bottomRight - the rectangle's bottom-right corner in stage coordinates.
 * @returns the shortest distance to any of the four edges.
 */
export function distanceToRectBorder(
  point: StagePoint,
  topLeft: StagePoint,
  bottomRight: StagePoint,
): number {
  const topRight: StagePoint = { x: bottomRight.x, y: topLeft.y }
  const bottomLeft: StagePoint = { x: topLeft.x, y: bottomRight.y }
  return Math.min(
    distanceToSegment(point, topLeft, topRight),
    distanceToSegment(point, topRight, bottomRight),
    distanceToSegment(point, bottomRight, bottomLeft),
    distanceToSegment(point, bottomLeft, topLeft),
  )
}

/** One axis of the "covered pixel nearest this endpoint" rule. */
function endpointAxis(edge: number, other: number, size: number): number {
  if (edge === other)
    return clamp(edge, 0, size - 1)
  // The lower edge is the first covered pixel's border; the higher edge is
  // the last covered pixel's far border, so the pixel before it is covered.
  return clamp(edge > other
? edge - 1
: edge, 0, size - 1)
}

/**
 * The pixel cell nearest one endpoint of a segment, on each axis.
 *
 * A vertical segment from edge 0 to edge 5 covers rows 0–4: the start label is
 * row 0 and the end label is row 4. Selecting the other way around flips the
 * labels, never the count.
 * @param point - this endpoint (snapped edge coordinates).
 * @param other - the other endpoint.
 * @param image - the decoded image size.
 * @returns the 0-based pixel label for this endpoint.
 */
export function endpointPixel(point: EdgePoint, other: EdgePoint, image: ImageSize): PixelPoint {
  return {
    x: endpointAxis(point.x, other.x, image.width),
    y: endpointAxis(point.y, other.y, image.height),
  }
}

/**
 * Format a zoom scale as the percentage the toolbar shows. Every interaction
 * step is quantized to 1% first (see {@link quantizeZoom}), so the display is
 * a whole number above 1%. Below 1% (only a very large document fitted down)
 * one decimal still has to exist, or the readout would collapse to 0%.
 * @param scale - CSS pixels per image pixel (1 = 100%).
 * @returns a compact percentage.
 */
export function formatZoom(scale: number): string {
  const percent = scale * 100
  if (percent >= 1)
    return `${Math.round(percent)}%`
  if (percent >= 0.1)
    return `${percent.toFixed(1)}%`
  return `${percent.toFixed(2)}%`
}

/**
 * Snap a zoom scale to a whole percentage point (0.1% below 1%).
 * The fit scale is intentionally left exact; it is a one-shot framing, not a
 * step the reader takes.
 * @param scale - the raw scale produced by a wheel notch or a toolbar button.
 * @returns the quantized scale, inside the supported range.
 */
export function quantizeZoom(scale: number): number {
  const clamped = Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale))
  if (clamped >= 0.01)
    return Math.round(clamped * 100) / 100
  return Math.round(clamped * 1000) / 1000
}

/** An axis-aligned bounding box in stage CSS pixels. */
export interface LabelRect {
  left: number
  top: number
  right: number
  bottom: number
  width: number
  height: number
  centerX: number
  centerY: number
}

/** One positioned measurement label in stage CSS pixels. */
export interface PlacedLabel extends LabelRect {
  text: string
}

/** Screen-space layout for the three labels of one measurement. */
export interface MeasurementLabelLayout {
  result: PlacedLabel
  start: PlacedLabel
  end: PlacedLabel
}

/** Screen-space layout for the four labels of one rectangle measurement. */
export interface RectLabelLayout {
  width: PlacedLabel
  height: PlacedLabel
  topLeft: PlacedLabel
  bottomRight: PlacedLabel
}

/** Tuning parameters for {@link layoutMeasurementLabels} (all in CSS px). */
export interface MeasurementLabelOptions {
  /** Radius of the endpoint handle dot (default 4 px = 8 px diameter). */
  handleRadius?: number
  /** Half of the main line stroke width (default 1.5 px = 3 px stroke). */
  strokeHalfWidth?: number
  /** Minimum clear air gap between a label box and the segment / ticks (default 8 px). */
  lineClearance?: number
  /** Minimum clear air gap between an endpoint label and its endpoint dot (default 8 px). */
  endpointClearance?: number
  /** Minimum gap between any two label boxes (default 6 px). */
  labelGap?: number
  /** Half-length of the perpendicular calibration tick in CSS px (`0.5 * scale`, default 0). */
  tickHalfLength?: number
  /** Font size of the length readout label (default 24 px). */
  resultFontSize?: number
  /** Font size of the endpoint coordinate labels (default 20 px). */
  pointFontSize?: number
}

/** Default font sizes matching `--dsw-font-xl-24` and `--dsw-font-l-20`. */
const DEFAULT_RESULT_FONT_SIZE = 24
const DEFAULT_POINT_FONT_SIZE = 20
const DEFAULT_HANDLE_RADIUS = 4
const DEFAULT_STROKE_HALF_WIDTH = 1.5
const DEFAULT_LINE_CLEARANCE = 8
const DEFAULT_ENDPOINT_CLEARANCE = 8
const DEFAULT_LABEL_GAP = 6

/** Build a {@link LabelRect} from its center and size. */
function makeLabelRect(centerX: number, centerY: number, width: number, height: number): LabelRect {
  const hw = width / 2
  const hh = height / 2
  return {
    left: centerX - hw,
    top: centerY - hh,
    right: centerX + hw,
    bottom: centerY + hh,
    width,
    height,
    centerX,
    centerY,
  }
}

/**
 * Estimate a label's rendered screen size (CSS px) for `tabular-nums` sans-serif
 * text. Slightly conservative so the actual glyph box stays inside the reserved
 * AABB across OS fonts.
 * @param text - label text.
 * @param fontSize - font size in CSS px.
 * @returns estimated `{ width, height }`.
 */
export function estimateLabelSize(text: string, fontSize: number): { width: number, height: number } {
  let emWidth = 0
  for (const ch of text) {
    if (ch === '.' || ch === ',' || ch === '(' || ch === ')')
      emWidth += 0.38
    else if (ch === ' ')
      emWidth += 0.34
    else
      emWidth += 0.64
  }
  return {
    width: Math.ceil(emWidth * fontSize) + 8,
    height: Math.ceil(fontSize * 1.35) + 4,
  }
}

/** Whether two axis-aligned boxes overlap (or come closer than `gap`). */
export function rectsOverlap(a: LabelRect, b: LabelRect, gap = 0): boolean {
  return !(
    a.right + gap <= b.left
    || b.right + gap <= a.left
    || a.bottom + gap <= b.top
    || b.bottom + gap <= a.top
  )
}

/** Whether a point lies inside (or on the boundary of) a rectangle. */
function pointInRect(p: StagePoint, rect: LabelRect): boolean {
  return p.x >= rect.left && p.x <= rect.right && p.y >= rect.top && p.y <= rect.bottom
}

/** Minimum distance from a point to a rectangle (0 if inside). */
function distancePointToRect(p: StagePoint, rect: LabelRect): number {
  const dx = p.x < rect.left
    ? rect.left - p.x
    : p.x > rect.right
      ? p.x - rect.right
      : 0
  const dy = p.y < rect.top
    ? rect.top - p.y
    : p.y > rect.bottom
      ? p.y - rect.bottom
      : 0
  return Math.hypot(dx, dy)
}

/** Liang–Barsky segment-vs-AABB intersection test. */
function segmentIntersectsRect(a: StagePoint, b: StagePoint, rect: LabelRect): boolean {
  if (pointInRect(a, rect) || pointInRect(b, rect))
    return true
  const dx = b.x - a.x
  const dy = b.y - a.y
  let t0 = 0
  let t1 = 1
  const clip = (p: number, q: number): boolean => {
    if (p === 0)
      return q >= 0
    const r = q / p
    if (p < 0) {
      if (r > t1)
        return false
      if (r > t0)
        t0 = r
    }
    else {
      if (r < t0)
        return false
      if (r < t1)
        t1 = r
    }
    return true
  }
  return clip(-dx, a.x - rect.left)
    && clip(dx, rect.right - a.x)
    && clip(-dy, a.y - rect.top)
    && clip(dy, rect.bottom - a.y)
}

/**
 * Exact minimum Euclidean distance from an AABB to a line segment in stage
 * pixels (0 when the segment touches or intersects the rectangle).
 * @param rect - label bounding box.
 * @param a - segment start.
 * @param b - segment end.
 * @returns minimum distance in CSS px.
 */
export function distanceRectToSegment(rect: LabelRect, a: StagePoint, b: StagePoint): number {
  if (segmentIntersectsRect(a, b, rect))
    return 0
  const d0 = distancePointToRect(a, rect)
  const d1 = distancePointToRect(b, rect)
  const d2 = distanceToSegment({ x: rect.left, y: rect.top }, a, b)
  const d3 = distanceToSegment({ x: rect.right, y: rect.top }, a, b)
  const d4 = distanceToSegment({ x: rect.left, y: rect.bottom }, a, b)
  const d5 = distanceToSegment({ x: rect.right, y: rect.bottom }, a, b)
  return Math.min(d0, d1, d2, d3, d4, d5)
}

/**
 * Distance from the box center offset needed so a box of half-extents `(hw, hh)`
 * clears a point/line along unit direction `(dx, dy)` by `margin`.
 */
function supportOffset(hw: number, hh: number, dx: number, dy: number, margin: number): number {
  return hw * Math.abs(dx) + hh * Math.abs(dy) + margin
}

/**
 * Place the three measurement labels (`result`, `start`, `end`) in stage
 * space with drag-order symmetry and AABB collision avoidance.
 *
 * The segment is first canonicalized (`p0` is the leftmost, or topmost on a
 * vertical line) so dragging A→B and B→A produce identical geometry with no
 * inward collisions. Candidate offsets along the canonical normal and outward
 * tangents are then scored and pushed out until every label clears the
 * segment (plus handle dots and ticks) and all three boxes are pairwise
 * disjoint.
 *
 * @param start - measured start point in stage CSS px.
 * @param end - measured end point in stage CSS px.
 * @param resultText - formatted length text (e.g. `"9.22 px"`).
 * @param startText - formatted start pixel text (e.g. `"(10,20)"`).
 * @param endText - formatted end pixel text (e.g. `"(19,22)"`).
 * @param options - optional clearance and typography overrides.
 * @returns positioned screen-space boxes for `result`, `start`, and `end`.
 */
export function layoutMeasurementLabels(
  start: StagePoint,
  end: StagePoint,
  resultText: string,
  startText: string,
  endText: string,
  options: MeasurementLabelOptions = {},
): MeasurementLabelLayout {
  const handleRadius = options.handleRadius ?? DEFAULT_HANDLE_RADIUS
  const strokeHalfWidth = options.strokeHalfWidth ?? DEFAULT_STROKE_HALF_WIDTH
  const lineClearance = (options.lineClearance ?? DEFAULT_LINE_CLEARANCE) + strokeHalfWidth
  const endpointClearance = (options.endpointClearance ?? DEFAULT_ENDPOINT_CLEARANCE) + handleRadius
  const labelGap = options.labelGap ?? DEFAULT_LABEL_GAP
  const tickHalf = options.tickHalfLength ?? 0
  const resultFontSize = options.resultFontSize ?? DEFAULT_RESULT_FONT_SIZE
  const pointFontSize = options.pointFontSize ?? DEFAULT_POINT_FONT_SIZE

  // Canonicalize endpoint order so layout is independent of drag direction.
  const swapped = start.x > end.x || (start.x === end.x && start.y > end.y)
  const p0 = swapped ? end : start
  const p1 = swapped ? start : end
  const text0 = swapped ? endText : startText
  const text1 = swapped ? startText : endText

  const dx = p1.x - p0.x
  const dy = p1.y - p0.y
  const span = Math.hypot(dx, dy)
  const ux = span === 0
    ? 1
    : dx / span
  const uy = span === 0
    ? 0
    : dy / span
  // Consistent upper/left normal: since ux >= 0, (-ux <= 0) points upward on
  // horizontal/diagonal segments, and left (-1, 0) on vertical segments.
  const nx = uy
  const ny = -ux

  const mid: StagePoint = {
    x: (p0.x + p1.x) / 2,
    y: (p0.y + p1.y) / 2,
  }

  // Obstacles: the main segment and (when zoomed in) the two endpoint ticks.
  const obstacles: Array<[StagePoint, StagePoint]> = [
    [p0, p1],
  ]
  if (tickHalf > 0) {
    obstacles.push(
      [
        { x: p0.x - nx * tickHalf, y: p0.y - ny * tickHalf },
        { x: p0.x + nx * tickHalf, y: p0.y + ny * tickHalf },
      ],
      [
        { x: p1.x - nx * tickHalf, y: p1.y - ny * tickHalf },
        { x: p1.x + nx * tickHalf, y: p1.y + ny * tickHalf },
      ],
    )
  }

  const clearsObstacles = (rect: LabelRect): boolean => {
    for (let i = 0; i < obstacles.length; i++) {
      const [oa, ob] = obstacles[i]!
      const needed = i === 0
        ? lineClearance
        : Math.max(lineClearance - strokeHalfWidth, 4)
      if (distanceRectToSegment(rect, oa, ob) < needed)
        return false
    }
    return true
  }

  const clearsAll = (rect: LabelRect, placed: LabelRect[]): boolean => {
    if (!clearsObstacles(rect))
      return false
    for (const other of placed) {
      if (rectsOverlap(rect, other, labelGap))
        return false
    }
    return true
  }

  const sizeResult = estimateLabelSize(resultText, resultFontSize)
  const size0 = estimateLabelSize(text0, pointFontSize)
  const size1 = estimateLabelSize(text1, pointFontSize)

  /**
   * Find the closest collision-free position for a box of `size` anchored at
   * `anchor`, searching candidate rays in preference order.
   */
  const placeFromCandidates = (
    anchor: StagePoint,
    size: { width: number, height: number },
    dirs: ReadonlyArray<readonly [number, number]>,
    baseMargin: number,
    placed: LabelRect[],
  ): LabelRect => {
    const hw = size.width / 2
    const hh = size.height / 2
    const maxExtraSteps = 20
    const stepSize = 6
    let bestRect: LabelRect | null = null
    let bestScore = Number.POSITIVE_INFINITY

    for (let dIdx = 0; dIdx < dirs.length; dIdx++) {
      const [rawX, rawY] = dirs[dIdx]!
      const len = Math.hypot(rawX, rawY)
      if (len === 0)
        continue
      const dirX = rawX / len
      const dirY = rawY / len
      const baseDist = supportOffset(hw, hh, dirX, dirY, baseMargin)

      for (let step = 0; step <= maxExtraSteps; step++) {
        const dist = baseDist + step * stepSize
        const rect = makeLabelRect(
          anchor.x + dirX * dist,
          anchor.y + dirY * dist,
          size.width,
          size.height,
        )
        if (clearsAll(rect, placed)) {
          // Prefer earlier directions on ties, and smallest push-out distance.
          const score = step * stepSize + dIdx * 3
          if (score < bestScore) {
            bestScore = score
            bestRect = rect
          }
          break
        }
      }
    }

    if (bestRect !== null)
      return bestRect

    // Fallback: push along the primary direction far enough to clear everything.
    const [rawX, rawY] = dirs[0]!
    const len = Math.hypot(rawX, rawY) || 1
    const dirX = rawX / len
    const dirY = rawY / len
    let dist = supportOffset(hw, hh, dirX, dirY, baseMargin)
    for (let step = 0; step < 60; step++) {
      const rect = makeLabelRect(
        anchor.x + dirX * dist,
        anchor.y + dirY * dist,
        size.width,
        size.height,
      )
      if (clearsAll(rect, placed))
        return rect
      dist += 8
    }
    return makeLabelRect(
      anchor.x + dirX * dist,
      anchor.y + dirY * dist,
      size.width,
      size.height,
    )
  }

  // Build outward rays strictly in the canonical segment frame:
  // - Result prefers the upper/left normal `n`, falling back to `-n` or angled normals.
  const resultDirs: ReadonlyArray<readonly [number, number]> = [
    [nx, ny],
    [nx - ux * 0.35, ny - uy * 0.35],
    [nx + ux * 0.35, ny + uy * 0.35],
    [-nx, -ny],
    [-nx - ux * 0.35, -ny - uy * 0.35],
    [-nx + ux * 0.35, -ny + uy * 0.35],
  ]

  // - p0 prefers outward `-u`, then angled outward away from the segment.
  const p0Dirs: ReadonlyArray<readonly [number, number]> = [
    [-ux, -uy],
    [-ux + nx * 0.55, -uy + ny * 0.55],
    [-ux - nx * 0.55, -uy - ny * 0.55],
    [-ux + nx * 1.1, -uy + ny * 1.1],
    [-ux - nx * 1.1, -uy - ny * 1.1],
    [-nx, -ny],
    [nx, ny],
  ]

  // - p1 prefers outward `+u`, then angled outward away from the segment.
  const p1Dirs: ReadonlyArray<readonly [number, number]> = [
    [ux, uy],
    [ux + nx * 0.55, uy + ny * 0.55],
    [ux - nx * 0.55, uy - ny * 0.55],
    [ux + nx * 1.1, uy + ny * 1.1],
    [ux - nx * 1.1, uy - ny * 1.1],
    [-nx, -ny],
    [nx, ny],
  ]

  const placed: LabelRect[] = []
  const rectResult = placeFromCandidates(mid, sizeResult, resultDirs, lineClearance + handleRadius, placed)
  placed.push(rectResult)
  const rect0 = placeFromCandidates(p0, size0, p0Dirs, endpointClearance, placed)
  placed.push(rect0)
  const rect1 = placeFromCandidates(p1, size1, p1Dirs, endpointClearance, placed)

  const labelResult: PlacedLabel = { text: resultText, ...rectResult }
  const label0: PlacedLabel = { text: text0, ...rect0 }
  const label1: PlacedLabel = { text: text1, ...rect1 }

  return {
    result: labelResult,
    start: swapped ? label1 : label0,
    end: swapped ? label0 : label1,
  }
}

/**
 * Place the four rectangle measurement labels (`width`, `height`, `topLeft`,
 * `bottomRight`) in stage space with AABB collision avoidance against the
 * rectangle's four border edges and against one another.
 *
 * @param topLeft - rectangle top-left corner in stage CSS px.
 * @param bottomRight - rectangle bottom-right corner in stage CSS px.
 * @param widthText - formatted width text (e.g. `"12 px"`).
 * @param heightText - formatted height text (e.g. `"8 px"`).
 * @param topLeftText - formatted top-left pixel text (e.g. `"(2,3)"`).
 * @param bottomRightText - formatted bottom-right pixel text (e.g. `"(13,10)"`).
 * @param options - optional clearance and typography overrides.
 * @returns positioned screen-space boxes for all four labels.
 */
export function layoutRectLabels(
  topLeft: StagePoint,
  bottomRight: StagePoint,
  widthText: string,
  heightText: string,
  topLeftText: string,
  bottomRightText: string,
  options: MeasurementLabelOptions = {},
): RectLabelLayout {
  const handleRadius = options.handleRadius ?? DEFAULT_HANDLE_RADIUS
  const strokeHalfWidth = options.strokeHalfWidth ?? DEFAULT_STROKE_HALF_WIDTH
  const lineClearance = (options.lineClearance ?? DEFAULT_LINE_CLEARANCE) + strokeHalfWidth
  const endpointClearance = (options.endpointClearance ?? DEFAULT_ENDPOINT_CLEARANCE) + handleRadius
  const labelGap = options.labelGap ?? DEFAULT_LABEL_GAP
  const resultFontSize = options.resultFontSize ?? DEFAULT_RESULT_FONT_SIZE
  const pointFontSize = options.pointFontSize ?? DEFAULT_POINT_FONT_SIZE

  const topRight: StagePoint = { x: bottomRight.x, y: topLeft.y }
  const bottomLeft: StagePoint = { x: topLeft.x, y: bottomRight.y }
  const edges: Array<[StagePoint, StagePoint]> = [
    [topLeft, topRight],
    [topRight, bottomRight],
    [bottomRight, bottomLeft],
    [bottomLeft, topLeft],
  ]

  const clearsAll = (rect: LabelRect, placed: LabelRect[]): boolean => {
    for (const [ea, eb] of edges) {
      if (distanceRectToSegment(rect, ea, eb) < lineClearance)
        return false
    }
    for (const other of placed) {
      if (rectsOverlap(rect, other, labelGap))
        return false
    }
    return true
  }

  const placeFromCandidates = (
    anchor: StagePoint,
    size: { width: number, height: number },
    dirs: ReadonlyArray<readonly [number, number]>,
    baseMargin: number,
    placed: LabelRect[],
  ): LabelRect => {
    const hw = size.width / 2
    const hh = size.height / 2
    const maxExtraSteps = 20
    const stepSize = 6
    let bestRect: LabelRect | null = null
    let bestScore = Number.POSITIVE_INFINITY

    for (let dIdx = 0; dIdx < dirs.length; dIdx++) {
      const [rawX, rawY] = dirs[dIdx]!
      const len = Math.hypot(rawX, rawY)
      if (len === 0)
        continue
      const dirX = rawX / len
      const dirY = rawY / len
      const baseDist = supportOffset(hw, hh, dirX, dirY, baseMargin)

      for (let step = 0; step <= maxExtraSteps; step++) {
        const dist = baseDist + step * stepSize
        const rect = makeLabelRect(
          anchor.x + dirX * dist,
          anchor.y + dirY * dist,
          size.width,
          size.height,
        )
        if (clearsAll(rect, placed)) {
          const score = step * stepSize + dIdx * 3
          if (score < bestScore) {
            bestScore = score
            bestRect = rect
          }
          break
        }
      }
    }

    if (bestRect !== null)
      return bestRect

    const [rawX, rawY] = dirs[0]!
    const len = Math.hypot(rawX, rawY) || 1
    const dirX = rawX / len
    const dirY = rawY / len
    let dist = supportOffset(hw, hh, dirX, dirY, baseMargin)
    for (let step = 0; step < 60; step++) {
      const rect = makeLabelRect(
        anchor.x + dirX * dist,
        anchor.y + dirY * dist,
        size.width,
        size.height,
      )
      if (clearsAll(rect, placed))
        return rect
      dist += 8
    }
    return makeLabelRect(
      anchor.x + dirX * dist,
      anchor.y + dirY * dist,
      size.width,
      size.height,
    )
  }

  const topMid: StagePoint = { x: (topLeft.x + bottomRight.x) / 2, y: topLeft.y }
  const rightMid: StagePoint = { x: bottomRight.x, y: (topLeft.y + bottomRight.y) / 2 }

  const widthDirs: ReadonlyArray<readonly [number, number]> = [
    [0, -1],
    [-0.35, -1],
    [0.35, -1],
    [0, 1],
    [-0.35, 1],
    [0.35, 1],
  ]
  const heightDirs: ReadonlyArray<readonly [number, number]> = [
    [1, 0],
    [1, -0.35],
    [1, 0.35],
    [-1, 0],
    [-1, -0.35],
    [-1, 0.35],
  ]
  const topLeftDirs: ReadonlyArray<readonly [number, number]> = [
    [-1, -1],
    [-1, -0.45],
    [-0.45, -1],
    [-1, 0],
    [0, -1],
    [-1, 0.45],
  ]
  const bottomRightDirs: ReadonlyArray<readonly [number, number]> = [
    [1, 1],
    [1, 0.45],
    [0.45, 1],
    [1, 0],
    [0, 1],
    [0.45, -1],
  ]

  const placed: LabelRect[] = []
  const rectWidth = placeFromCandidates(
    topMid,
    estimateLabelSize(widthText, resultFontSize),
    widthDirs,
    lineClearance + handleRadius,
    placed,
  )
  placed.push(rectWidth)
  const rectHeight = placeFromCandidates(
    rightMid,
    estimateLabelSize(heightText, resultFontSize),
    heightDirs,
    lineClearance + handleRadius,
    placed,
  )
  placed.push(rectHeight)
  const rectTopLeft = placeFromCandidates(
    topLeft,
    estimateLabelSize(topLeftText, pointFontSize),
    topLeftDirs,
    endpointClearance,
    placed,
  )
  placed.push(rectTopLeft)
  const rectBottomRight = placeFromCandidates(
    bottomRight,
    estimateLabelSize(bottomRightText, pointFontSize),
    bottomRightDirs,
    endpointClearance,
    placed,
  )

  return {
    width: { text: widthText, ...rectWidth },
    height: { text: heightText, ...rectHeight },
    topLeft: { text: topLeftText, ...rectTopLeft },
    bottomRight: { text: bottomRightText, ...rectBottomRight },
  }
}
