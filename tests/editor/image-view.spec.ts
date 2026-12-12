/**
 * Geometry spec for the built-in image viewer: the fit/zoom/pan transform,
 * 25% overscroll clamp, pixel coordinate lookup, and zoom quantization.
 */
import { describe, expect, it } from 'vitest'
import {
  OVERSCROLL_RATIO,
  PIXEL_GRID_MIN_SCALE,
  clamp,
  clampTransform,
  fitTransform,
  formatZoom,
  pixelUnderStage,
  quantizeZoom,
  stageToEdge,
  zoomAt,
} from '../../src/client/builtins/image-view.ts'

const IMAGE_5 = { width: 5, height: 5 }

describe('image view transform', () => {
  it('fits inside the stage with padding, centered', () => {
    const view = fitTransform({ width: 1000, height: 500 }, { width: 400, height: 400 })
    // 400 - 2×16 = 368 available on the limiting axis.
    expect(view.scale).toBe(0.368)
    expect(view.tx).toBe(16)
    expect(view.ty).toBe(108)
  })

  it('never upscales a small image on open', () => {
    const view = fitTransform({ width: 10, height: 10 }, { width: 400, height: 400 })
    expect(view.scale).toBe(1)
    expect(view.tx).toBe(195)
    expect(view.ty).toBe(195)
  })

  it('centers an image smaller than the stage when clamped', () => {
    expect(clampTransform({ scale: 1, tx: 0, ty: -900 }, { width: 10, height: 10 }, { width: 400, height: 400 }))
      .toEqual({ scale: 1, tx: 195, ty: 195 })
  })

  it('lets a larger image pan into an overscroll margin of 25% of the stage', () => {
    const image = { width: 1000, height: 1000 }
    const stage = { width: 400, height: 400 }
    // 25% of 400 = 100 CSS px of blank stage allowed on each side.
    expect(clampTransform({ scale: 1, tx: -200, ty: -100 }, image, stage))
      .toEqual({ scale: 1, tx: -200, ty: -100 })
    // Pulled past the left/top edge: stop at the overscroll limit, not at 0.
    expect(clampTransform({ scale: 1, tx: 100, ty: 100 }, image, stage))
      .toEqual({ scale: 1, tx: 100, ty: 100 })
    expect(clampTransform({ scale: 1, tx: 500, ty: 500 }, image, stage))
      .toEqual({ scale: 1, tx: 100, ty: 100 })
    // Pulled past the right/bottom edge: the image may leave 100 px of blank.
    expect(clampTransform({ scale: 1, tx: -1000, ty: -1000 }, image, stage))
      .toEqual({ scale: 1, tx: -700, ty: -700 })
  })

  it('keeps the overscroll per axis, so a fitting axis stays centered', () => {
    // 1000 × 10 at 100% in a 400 × 400 stage: only the x axis may pan.
    expect(clampTransform({ scale: 1, tx: 50, ty: 900 }, { width: 1000, height: 10 }, { width: 400, height: 400 }))
      .toEqual({ scale: 1, tx: 50, ty: 195 })
    expect(OVERSCROLL_RATIO).toBe(0.25)
  })

  it('zooms around the anchor point, keeping it stationary', () => {
    const zoomed = zoomAt({ scale: 1, tx: 0, ty: 0 }, 2, { x: 100, y: 50 })
    expect(zoomed).toEqual({ scale: 2, tx: -100, ty: -50 })
    expect(stageToEdge(zoomed, { x: 100, y: 50 })).toEqual({ x: 100, y: 50 })
  })

  it('reports the pixel under a stage point, or null outside the image', () => {
    const view = { scale: 10, tx: 20, ty: 30 }
    expect(pixelUnderStage(view, { x: 20, y: 30 }, IMAGE_5)).toEqual({ x: 0, y: 0 })
    // Right border belongs to no pixel.
    expect(pixelUnderStage(view, { x: 70, y: 30 }, IMAGE_5)).toBeNull()
    expect(pixelUnderStage(view, { x: 19, y: 30 }, IMAGE_5)).toBeNull()
    expect(pixelUnderStage(view, { x: 69.9, y: 30 }, IMAGE_5)).toEqual({ x: 4, y: 0 })
  })
})

describe('zoom display', () => {
  it('keeps no decimal percentage at normal zoom levels', () => {
    expect(formatZoom(1)).toBe('100%')
    expect(formatZoom(32)).toBe('3200%')
    expect(formatZoom(0.125)).toBe('13%')
    expect(formatZoom(0.33333)).toBe('33%')
    // Only a huge document fitted below 1% keeps a decimal, or it would read 0%.
    expect(formatZoom(0.001)).toBe('0.1%')
  })

  it('quantizes interaction zoom to whole percentages', () => {
    expect(quantizeZoom(1.7562)).toBe(1.76)
    expect(formatZoom(quantizeZoom(17.562))).toBe('1756%')
    // Below 1% the step is 0.1% so a fitted huge image does not collapse to 0.
    expect(quantizeZoom(0.0056)).toBe(0.006)
    expect(formatZoom(quantizeZoom(0.0056))).toBe('0.6%')
  })

  it('shows the pixel grid from Photoshop\'s 600% threshold', () => {
    expect(PIXEL_GRID_MIN_SCALE).toBe(6)
  })

  it('clamps into a closed range', () => {
    expect(clamp(4, 0, 3)).toBe(3)
    expect(clamp(-1, 0, 3)).toBe(0)
  })
})
