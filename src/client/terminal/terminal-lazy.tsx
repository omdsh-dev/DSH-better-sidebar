/**
 * The chunk-resident bottom terminal (xterm lazy chunk): a light stub module
 * so the core-bundle descriptor can mount the terminal view without statically
 * pulling xterm (and the xterm stylesheet) into the startup path. The chunk
 * itself (src/client/chunks/terminal) loads on first render through the
 * host module system's `require.async('./client.terminal.js')`.
 */
import type { ComponentType } from 'react'
import type { TerminalBottomProps } from './terminal-view.tsx'
import { lazyChunkComponent } from '../shell/lazy-chunk.tsx'
// The terminal chunk duplicates this stylesheet's class map; the core owns
// its CSS so the chunk can stay style-metadata free (except xterm.css).
import './terminal.module.css'

/** The terminal view, deferred until its tab is first mounted. */
export const LazyTerminalBottom = lazyChunkComponent<TerminalBottomProps>(
  'terminal',
  mod => mod.TerminalBottomView as ComponentType<TerminalBottomProps> | undefined,
)
