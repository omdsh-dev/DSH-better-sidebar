/**
 * Module table the lazy chunk loader resolves its platform externals through.
 *
 * The desktop bundle carries its own React 18 + ReactDOM copy (DS Bot's
 * `dsBot.ui` ctx only exposes a hook subset), so the chunks it evaluates in the
 * same page must require that exact copy. Re-exported as one stable namespace
 * map consumed by `setChunkModuleSystem`.
 */
import * as React from 'react'
import * as ReactDOM from 'react-dom'
import * as ReactDOMClient from 'react-dom/client'
import * as ReactJsxRuntime from 'react/jsx-runtime'
import * as Primitives from './primitives.tsx'

export const desktopModuleTable: Record<string, unknown> = {
  'react': React,
  'react/jsx-runtime': ReactJsxRuntime,
  'react-dom': ReactDOM,
  'react-dom/client': ReactDOMClient,
  'cordis': {},
  '@deepseek-ai/dsh-client-ui-primitives/client': Primitives,
  '@deepseek-ai/dsh-client-ui-slots/client': {},
}

export const desktopModuleSystem = {
  import: async (specifier: string): Promise<unknown> => desktopModuleTable[specifier],
}
