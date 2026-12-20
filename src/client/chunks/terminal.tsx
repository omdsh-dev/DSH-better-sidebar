/**
 * Lazy chunk entry: the bottom workbench's terminal emulator (xterm.js + the
 * fit addon, several hundred KB). Built as the package-local chunk
 * `lib/client.terminal.js` and fetched only when the
 * bottom tray's terminal tab is first opened (see chunk-loader.ts and
 * src/client/terminal-view.tsx). Never import this module from the core bundle:
 * it pulls xterm into the startup path.
 */
export { TerminalBottomView } from '../terminal/terminal-view.tsx'
