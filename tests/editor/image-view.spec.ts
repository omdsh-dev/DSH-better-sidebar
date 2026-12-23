/**
 * Geometry spec for the built-in image viewer: the fit/zoom/pan transform,
 * 25% overscroll clamp, and zoom quantization.
 */
import { describe, expect, it } from 'vitest'
import {
  AUTO_SCROLL_EDGE,
  AUTO_SCROLL_MAX_STEP,
  autoScrollDelta,
  checkerTileSize,
  clamp,
  clampTransform,
  constrainAxis,
  coveredRect,
  distanceOf,
  distanceRectToSegment,
  distanceToRectBorder,
  distanceToSegment,
  edgeToStage,
  endpointPixel,
  fitTransform,
  formatZoom,
  layoutMeasurementLabels,
  layoutRectLabels,
  OVERSCROLL_RATIO,
  PIXEL_GRID_MIN_SCALE,
  pixelUnderStage,
  quantizeZoom,
  rectsOverlap,
  resizeRectCorner,
  resizeSegmentEndpoint,
  snapToEdge,
  stageToEdge,
  translateSegment,
  zoomAt,
} from '../../src/client/builtins/image-view.ts'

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

  it('shows the pixel grid above the 800% threshold and subdivides checkerboard N×N per pixel', () => {
    expect(PIXEL_GRID_MIN_SCALE).toBe(8)
    expect(checkerTileSize(8)).toBeNull()
    // 814% -> 1×1 checker per pixel (tile = 16.28 px).
    expect(checkerTileSize(8.14)).toBeCloseTo(16.28, 4)
    // 1442% -> 2×2 checkers per pixel (tile = 14.42 px).
    expect(checkerTileSize(14.42)).toBeCloseTo(14.42, 4)
    // 2400% -> 3×3 checkers per pixel (8 px square -> 16 px tile).
    expect(checkerTileSize(24)).toBe(16)
    // 3200% -> 4×4 checkers per pixel (8 px square -> 16 px tile).
    expect(checkerTileSize(32)).toBe(16)
  })

  it('clamps into a closed range', () => {
    expect(clamp(4, 0, 3)).toBe(3)
    expect(clamp(-1, 0, 3)).toBe(0)
  })
})

describe('pixel measurement geometry', () => {
  it('maps between stage and image edge coordinates and snaps to borders', () => {
    const view = { scale: 4, tx: 20, ty: 10 }
    const edge = stageToEdge(view, { x: 30, y: 22 })
    expect(edge).toEqual({ x: 2.5, y: 3 })
    expect(edgeToStage(view, edge)).toEqual({ x: 30, y: 22 })
    expect(snapToEdge({ x: 2.6, y: -3 }, { width: 10, height: 10 })).toEqual({ x: 3, y: 0 })
    expect(snapToEdge({ x: 14, y: 9.7 }, { width: 10, height: 10 })).toEqual({ x: 10, y: 10 })
  })

  it('reports the 0-based pixel cell under the cursor or null outside the image', () => {
    const view = { scale: 2, tx: 10, ty: 20 }
    const image = { width: 5, height: 4 }
    expect(pixelUnderStage(view, { x: 10, y: 20 }, image)).toEqual({ x: 0, y: 0 })
    expect(pixelUnderStage(view, { x: 19.9, y: 27.9 }, image)).toEqual({ x: 4, y: 3 })
    expect(pixelUnderStage(view, { x: 9.9, y: 20 }, image)).toBeNull()
    expect(pixelUnderStage(view, { x: 20, y: 20 }, image)).toBeNull()
  })

  it('computes distance, single-axis locking, and inclusive endpoint pixels', () => {
    expect(distanceOf({ x: 0, y: 0 }, { x: 3, y: 4 })).toEqual({ dx: 3, dy: 4, length: 5 })
    expect(constrainAxis({ x: 2, y: 3 }, { x: 8, y: 5 })).toEqual({ x: 8, y: 3 })
    expect(constrainAxis({ x: 2, y: 3 }, { x: 4, y: 9 })).toEqual({ x: 2, y: 9 })
    // Ties lock horizontal.
    expect(constrainAxis({ x: 2, y: 3 }, { x: 5, y: 6 })).toEqual({ x: 5, y: 3 })

    const image = { width: 5, height: 5 }
    // Vertical line 0 -> 5 covers pixel rows 0..4 in both drag directions.
    expect(endpointPixel({ x: 0, y: 0 }, { x: 0, y: 5 }, image)).toEqual({ x: 0, y: 0 })
    expect(endpointPixel({ x: 0, y: 5 }, { x: 0, y: 0 }, image)).toEqual({ x: 0, y: 4 })
    expect(endpointPixel({ x: 2, y: 5 }, { x: 2, y: 2 }, image)).toEqual({ x: 2, y: 4 })
  })

  it('measures point-to-segment distance in stage pixels for the eraser', () => {
    expect(distanceToSegment({ x: 5, y: 3 }, { x: 0, y: 0 }, { x: 10, y: 0 })).toBe(3)
    expect(distanceToSegment({ x: 13, y: 4 }, { x: 0, y: 0 }, { x: 10, y: 0 })).toBe(5)
    expect(distanceToSegment({ x: 3, y: 4 }, { x: 0, y: 0 }, { x: 0, y: 0 })).toBe(5)
  })

  it('resizes a segment endpoint strictly along its original direction without collapsing', () => {
    const image = { width: 100, height: 100 }
    // Horizontal segment (10,20) -> (30,20): vertical pointer drift is ignored.
    expect(resizeSegmentEndpoint({ x: 10, y: 20 }, { x: 30, y: 20 }, { x: 45, y: 90 }, image))
      .toEqual({ x: 45, y: 20 })
    // Trying to drag past the fixed start clamps at length 1 on the same side.
    expect(resizeSegmentEndpoint({ x: 10, y: 20 }, { x: 30, y: 20 }, { x: 2, y: 20 }, image))
      .toEqual({ x: 11, y: 20 })
    // Vertical segment (10,20) -> (10,40): horizontal pointer drift is ignored.
    expect(resizeSegmentEndpoint({ x: 10, y: 20 }, { x: 10, y: 40 }, { x: 80, y: 55 }, image))
      .toEqual({ x: 10, y: 55 })
    // Diagonal 3-4-5 ray (0,0) -> (3,4) extended to length 10 -> (6,8).
    expect(resizeSegmentEndpoint({ x: 0, y: 0 }, { x: 3, y: 4 }, { x: 6, y: 8 }, image))
      .toEqual({ x: 6, y: 8 })
  })

  it('translates a whole segment while preserving its delta and clamping inside the image', () => {
    const image = { width: 50, height: 40 }
    expect(translateSegment({ x: 10, y: 10 }, { x: 20, y: 10 }, { x: 5.2, y: -3.1 }, image))
      .toEqual({
a: { x: 15, y: 7 },
b: { x: 25, y: 7 },
})
    // Pushing past the right edge clamps both ends while keeping width = 10.
    expect(translateSegment({ x: 10, y: 10 }, { x: 20, y: 10 }, { x: 99, y: 0 }, image))
      .toEqual({
a: { x: 40, y: 10 },
b: { x: 50, y: 10 },
})
  })

  it('computes edge auto-scroll speed on each axis independently', () => {
    const stage = { width: 400, height: 300 }
    // Inside safe interior -> no scroll.
    expect(autoScrollDelta({ x: 200, y: 150 }, stage)).toEqual({ x: 0, y: 0 })
    // Halfway into the left band -> half max speed moving content right (+x).
    expect(autoScrollDelta({ x: AUTO_SCROLL_EDGE / 2, y: 150 }, stage))
      .toEqual({ x: AUTO_SCROLL_MAX_STEP / 2, y: 0 })
    // Past bottom-right border -> clamped at top speed on both axes (-x, -y).
    expect(autoScrollDelta({ x: 420, y: 330 }, stage))
      .toEqual({ x: -AUTO_SCROLL_MAX_STEP, y: -AUTO_SCROLL_MAX_STEP })
  })
})

describe('measurement label layout', () => {
  function assertValidLayout(
    start: { x: number, y: number },
    end: { x: number, y: number },
    layout: ReturnType<typeof layoutMeasurementLabels>,
    minSegDist = 0,
  ) {
    const boxes = [layout.result, layout.start, layout.end]
    for (const box of boxes) {
      expect(distanceRectToSegment(box, start, end)).toBeGreaterThan(minSegDist)
    }
    expect(rectsOverlap(layout.result, layout.start)).toBe(false)
    expect(rectsOverlap(layout.result, layout.end)).toBe(false)
    expect(rectsOverlap(layout.start, layout.end)).toBe(false)
  }

  it('keeps all three labels disjoint and clear of the segment across 0°–360° in 15° steps', () => {
    const origin = { x: 400, y: 300 }
    for (const length of [24, 90, 220]) {
      for (let deg = 0; deg < 360; deg += 15) {
        const rad = (deg * Math.PI) / 180
        const end = {
          x: origin.x + Math.cos(rad) * length,
          y: origin.y + Math.sin(rad) * length,
        }
        const layout = layoutMeasurementLabels(
          origin,
          end,
          '9.22 px',
          '(109,49)',
          '(118,51)',
        )
        assertValidLayout(origin, end, layout)
      }
    }
  })

  it('produces identical geometry regardless of drag direction', () => {
    const a = { x: 100, y: 120 }
    const b = { x: 190, y: 150 }
    const forward = layoutMeasurementLabels(a, b, '9.22 px', '(10,12)', '(19,15)')
    const reverse = layoutMeasurementLabels(b, a, '9.22 px', '(19,15)', '(10,12)')

    expect(reverse.result.centerX).toBeCloseTo(forward.result.centerX, 6)
    expect(reverse.result.centerY).toBeCloseTo(forward.result.centerY, 6)
    expect(reverse.start.centerX).toBeCloseTo(forward.end.centerX, 6)
    expect(reverse.start.centerY).toBeCloseTo(forward.end.centerY, 6)
    expect(reverse.end.centerX).toBeCloseTo(forward.start.centerX, 6)
    expect(reverse.end.centerY).toBeCloseTo(forward.start.centerY, 6)
  })

  it('separates all three labels on very short horizontal, vertical, and tilted segments', () => {
    const cases: Array<[{ x: number, y: number }, { x: number, y: number }, string, string, string]> = [
      // 1px & 2px horizontal (left→right and right→left)
      [
        { x: 200, y: 200 },
        { x: 201, y: 200 },
        '1 px',
        '(108,37)',
        '(109,37)',
      ],
      [
        { x: 201, y: 200 },
        { x: 200, y: 200 },
        '1 px',
        '(109,37)',
        '(108,37)',
      ],
      [
        { x: 200, y: 200 },
        { x: 202, y: 200 },
        '2 px',
        '(108,37)',
        '(109,37)',
      ],
      [
        { x: 202, y: 200 },
        { x: 200, y: 200 },
        '2 px',
        '(109,37)',
        '(108,37)',
      ],
      // 1px & 2px vertical (top→bottom and bottom→top)
      [
        { x: 200, y: 200 },
        { x: 200, y: 201 },
        '1 px',
        '(108,37)',
        '(108,38)',
      ],
      [
        { x: 200, y: 202 },
        { x: 200, y: 200 },
        '2 px',
        '(108,39)',
        '(108,37)',
      ],
      // 2.24px slightly tilted near 0° / 180° / 90° / 270°
      [
        { x: 200, y: 200 },
        { x: 202, y: 201 },
        '2.24 px',
        '(108,37)',
        '(109,38)',
      ],
      [
        { x: 202, y: 201 },
        { x: 200, y: 200 },
        '2.24 px',
        '(109,38)',
        '(108,37)',
      ],
      [
        { x: 202, y: 200 },
        { x: 200, y: 201 },
        '2.24 px',
        '(109,37)',
        '(108,38)',
      ],
      [
        { x: 200, y: 200 },
        { x: 201, y: 202 },
        '2.24 px',
        '(108,37)',
        '(109,39)',
      ],
      [
        { x: 201, y: 202 },
        { x: 200, y: 200 },
        '2.24 px',
        '(109,39)',
        '(108,37)',
      ],
    ]

    for (const [start, end, resultText, startText, endText] of cases) {
      assertValidLayout(start, end, layoutMeasurementLabels(start, end, resultText, startText, endText))
      // Also verify zoomed-in calibration ticks (`scale = 16` -> `tickHalfLength = 8`).
      assertValidLayout(
        start,
        end,
        layoutMeasurementLabels(start, end, resultText, startText, endText, { tickHalfLength: 8 }),
      )
    }
  })

  it('keeps labels clear of the 135°–225° problem angles reported in manual testing', () => {
    const start = { x: 300, y: 300 }
    // 135° down-left, 180° left, 225° up-left
    const end135 = { x: 240, y: 360 }
    const end180 = { x: 200, y: 300 }
    const end225 = { x: 240, y: 240 }
    assertValidLayout(start, end135, layoutMeasurementLabels(start, end135, '9.22 px', '(109,49)', '(102,55)'))
    assertValidLayout(start, end180, layoutMeasurementLabels(start, end180, '10 px', '(109,49)', '(99,49)'))
    assertValidLayout(start, end225, layoutMeasurementLabels(start, end225, '9.22 px', '(109,49)', '(102,42)'))
  })

  it('computes exact AABB-to-segment distance', () => {
    const rect = {
      left: 10,
      top: 10,
      right: 30,
      bottom: 20,
      width: 20,
      height: 10,
      centerX: 20,
      centerY: 15,
    }
    expect(distanceRectToSegment(rect, { x: 0, y: 15 }, { x: 40, y: 15 })).toBe(0)
    expect(distanceRectToSegment(rect, { x: 0, y: 25 }, { x: 40, y: 25 })).toBe(5)
    expect(distanceRectToSegment(rect, { x: 33, y: 24 }, { x: 50, y: 40 })).toBe(5)
  })
})

describe('rectangle measurement geometry and label layout', () => {
  it('normalizes inverted drags and matches endpointPixel corner semantics', () => {
    const image = { width: 4, height: 4 }
    const rect = coveredRect({ x: 4, y: 4 }, { x: 0, y: 0 })
    expect(rect).toEqual({
left: 0,
top: 0,
right: 4,
bottom: 4,
width: 4,
height: 4,
})
    const topLeftEdge = { x: rect.left, y: rect.top }
    const bottomRightEdge = { x: rect.right, y: rect.bottom }
    expect(endpointPixel(topLeftEdge, bottomRightEdge, image)).toEqual({ x: 0, y: 0 })
    expect(endpointPixel(bottomRightEdge, topLeftEdge, image)).toEqual({ x: 3, y: 3 })
  })

  it('resizes a rectangle corner while clamping to image bounds and keeping >= 1 px size', () => {
    const image = { width: 100, height: 80 }
    // Dragging bottom-right corner outward clamps to image size.
    expect(resizeRectCorner({ x: 10, y: 20 }, { x: 30, y: 40 }, { x: 120, y: 95 }, image)).toEqual({ x: 100, y: 80 })
    // Dragging bottom-right corner past fixed top-left stops at +1 px on both axes.
    expect(resizeRectCorner({ x: 10, y: 20 }, { x: 30, y: 40 }, { x: 5, y: 12 }, image)).toEqual({ x: 11, y: 21 })
    // Dragging top-left corner past fixed bottom-right stops at -1 px on both axes.
    expect(resizeRectCorner({ x: 30, y: 40 }, { x: 10, y: 20 }, { x: 50, y: 60 }, image)).toEqual({ x: 29, y: 39 })
  })

  it('computes shortest distance to the rectangle perimeter', () => {
    const tl = { x: 10, y: 20 }
    const br = { x: 50, y: 60 }
    expect(distanceToRectBorder({ x: 30, y: 20 }, tl, br)).toBe(0)
    expect(distanceToRectBorder({ x: 30, y: 25 }, tl, br)).toBe(5)
    expect(distanceToRectBorder({ x: 54, y: 63 }, tl, br)).toBe(5)
  })

  it('places all four rectangle labels without overlapping borders or each other', () => {
    const cases: Array<[{ x: number, y: number }, { x: number, y: number }, string, string, string, string]> = [
      [
{ x: 100, y: 100 },
{ x: 220, y: 180 },
'120 px',
'80 px',
'(0,0)',
'(119,79)',
],
      // Very small 4×4 CSS-px rectangle where all four labels compete for space.
      [
{ x: 200, y: 200 },
{ x: 204, y: 204 },
'4 px',
'4 px',
'(10,10)',
'(13,13)',
],
      // Narrow tall rectangle.
      [
{ x: 200, y: 120 },
{ x: 202, y: 260 },
'2 px',
'140 px',
'(5,0)',
'(6,139)',
],
    ]

    for (const [tl, br, wText, hText, tlText, brText] of cases) {
      const layout = layoutRectLabels(tl, br, wText, hText, tlText, brText)
      const boxes = [
layout.width,
layout.height,
layout.topLeft,
layout.bottomRight,
]
      const tr = { x: br.x, y: tl.y }
      const bl = { x: tl.x, y: br.y }
      const edges: Array<[{ x: number, y: number }, { x: number, y: number }]> = [
        [tl, tr],
        [tr, br],
        [br, bl],
        [bl, tl],
      ]
      for (const box of boxes) {
        for (const [ea, eb] of edges) {
          expect(distanceRectToSegment(box, ea, eb)).toBeGreaterThanOrEqual(9.5)
        }
      }
      for (let i = 0; i < boxes.length; i++) {
        for (let j = i + 1; j < boxes.length; j++) {
          expect(rectsOverlap(boxes[i]!, boxes[j]!, 5.5)).toBe(false)
        }
      }
    }
  })
})
