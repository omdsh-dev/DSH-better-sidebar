export {
  ClueFormatHost,
  type ClueFormatHostProps,
  type FormatRendererRegistry,
  TextDocumentContent,
  type TextDocumentContentProps,
} from './format-content.tsx'
export {
  clampWindowBox,
  clampWindowOrigin,
  initialWindowBox,
  maximizedWindowBox,
  placeWindowBox,
  resizeWindowBox,
  resizeWindowFromEdge,
  resolveWindowSize,
  WINDOW_MIN_HEIGHT,
  WINDOW_MIN_WIDTH,
  WINDOW_SIZE_PRESETS,
  WINDOW_VIEWPORT_MARGIN,
} from './geometry.ts'
/**
 * Public entry of the unified window host (S6).
 *
 * `createWindowHost()` returns the store the client service publishes as
 * `ctx.betterSidebar.windows`; `WindowHost` is mounted once by the plugin's
 * client activation. `ClueFormatHost` / `TextDocumentContent` are the
 * S1-format renderer seat and the built-in single-text carrier used by
 * structured content.
 */
export { createWindowHost, isWindowDocumentContent, windowHostLayerKey } from './host.ts'
export { raiseWindowLayer, subscribeWindowLayer, WINDOW_LAYER_BASE_Z } from './layer.ts'
export { registerWindowSidebarSurface } from './native-surface.tsx'
export type {
  BetterSidebarWindowsClientFace,
  ViewportSize,
  WindowBodyLayout,
  WindowBox,
  WindowContent,
  WindowDocumentContent,
  WindowHandle,
  WindowHostController,
  WindowHostOptions,
  WindowHostSnapshot,
  WindowNavigation,
  WindowOpenOptions,
  WindowPage,
  WindowPageView,
  WindowSidebarAdapter,
  WindowSize,
  WindowSizePreset,
  WindowUpdate,
  WindowView,
} from './types.ts'
export { WindowHost, type WindowHostProps } from './window-host.tsx'
