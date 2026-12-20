import type { HTMLAttributes, ReactNode } from 'react'

export interface MarkdownLabelsLike {
  code?: {
    copyLabel?: string
    copiedLabel?: string
    toolbarLabels?: {
      codeLabel?: string
      wrapLabel?: string
      unwrapLabel?: string
    }
  }
  footnotes?: string
}

export interface MarkdownExternalLinkHandler {
  (href: string): void
}

export interface MarkdownDelegateFenceInfo {
  readonly lang: string
  readonly code: string
  readonly streaming: boolean
  readonly meta?: string | undefined
}

export interface MarkdownDelegate {
  getTriggerProps?: (
    target: unknown,
  ) => Pick<HTMLAttributes<HTMLElement>, 'onContextMenu' | 'onKeyDown' | 'tabIndex'> | undefined
  fileImages?: unknown
  openExternalLink?: MarkdownExternalLinkHandler | undefined
  openFile?: (path: string, options?: { line?: number }) => void
  renderCode?: (fence: MarkdownDelegateFenceInfo) => ReactNode
}
