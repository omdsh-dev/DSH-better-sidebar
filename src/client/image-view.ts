/**
 * Geometry behind the built-in image viewer.
 *
 * The viewer works in three coordinate spaces:
 *
 * - **image edge** — origin at the image's top-left corner, one unit per pixel
 *   BORDER (`0 … width`, `0 … height`).
 * - **image pixel** — origin at the same corner, one unit per pixel CELL
 *   (`0 … width-1`, `0 … height-1`). The status bar uses it to report the
 *   pixel under the cursor.
 * - **stage** — CSS pixels relative to the stage's top-left corner. The view
 *   renders `stage = origin + imageEdge × scale`.
 *
 * Pure (no React, no DOM) so every rule here is unit-testable.
 */

/** A point on the pixel grid, in image edge coordinates. */
export interface EdgePoint {
  x: number
  y: number
}

/** A pixel cell index (integers, `0 … size-1`). */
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

/** Smallest zoom (0.1%); below it a large document would lose its frame. */
export const MIN_SCALE = 0.001

/** Largest zoom (3200%), Photoshop's own ceiling. */
export const MAX_SCALE = 32

/**
 * The zoom at which the pixel grid appears. Photoshop draws its pixel grid
 * from 600% up, and below that a 1 px line would eat too much of a pixel to
 * read the artwork.
 */
export const PIXEL_GRID_MIN_SCALE = 6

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
  if (!hasSize(image) || !hasSize(stage)) return { scale: 1, tx: 0, ty: 0 }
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
  if (!hasSize(image) || !hasSize(stage)) return view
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
  if (tx === view.tx && ty === view.ty) return view
  return { scale: view.scale, tx, ty }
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
  if (view.scale <= 0) return { scale, tx: 0, ty: 0 }
  const ratio = scale / view.scale
  return {
    scale,
    tx: anchor.x - (anchor.x - view.tx) * ratio,
    ty: anchor.y - (anchor.y - view.ty) * ratio,
  }
}

/**
 * Convert a stage point into image edge coordinates (fractional).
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
 * The pixel cell under a stage point, or `null` when the point is outside the
 * image. Used by the status bar readout.
 * @param view - the current transform.
 * @param point - the stage point.
 * @param image - the decoded image size.
 * @returns the 0-based pixel index.
 */
export function pixelUnderStage(view: ViewTransform, point: StagePoint, image: ImageSize): PixelPoint | null {
  const edge = stageToEdge(view, point)
  if (edge.x < 0 || edge.y < 0 || edge.x >= image.width || edge.y >= image.height) return null
  return {
    x: clamp(Math.floor(edge.x), 0, image.width - 1),
    y: clamp(Math.floor(edge.y), 0, image.height - 1),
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
  if (percent >= 1) return `${Math.round(percent)}%`
  if (percent >= 0.1) return `${percent.toFixed(1)}%`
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
  if (clamped >= 0.01) return Math.round(clamped * 100) / 100
  return Math.round(clamped * 1000) / 1000
}
