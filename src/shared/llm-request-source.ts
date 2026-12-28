/**
 * The producer-owned source kind for the plugin's ONE-SHOT LLM requests.
 *
 * The commit-message suggestion and the selection translation call the
 * harness LLM service directly (no agent, no session event). The retired side
 * chat used to spend the shared `plugin:dsh-better-sidebar` kind on its
 * context-injection rows; that producer is gone with its backend, so the two
 * request paths get their own declared kind instead of borrowing the clue
 * injection's `clueContext` variant.
 */
import type {} from '@deepseek-ai/dsh-llm/types'

/** Source kind stamped on a one-shot request's synthetic user message. */
export const LLM_REQUEST_SOURCE_KIND = 'plugin:dsh-better-sidebar:llm'

declare module '@deepseek-ai/dsh-llm/types' {
  interface MessageSourceMap {
    'dsh-better-sidebar-llm-request': {
      readonly kind: typeof LLM_REQUEST_SOURCE_KIND
      readonly form: 'catalog'
    }
  }
}
