/**
 * Protocol and URL helpers for the embedded draw.io editor iframe.
 *
 * draw.io's Embed Mode (`embed=1&proto=json`) communicates with the host page
 * solely through JSON-encoded `postMessage` frames. Keeping URL validation and
 * frame parsing pure here lets both the component and unit tests exercise the
 * security boundary (scheme checks, origin matching, malformed messages)
 * without a browser iframe.
 */

/** Default public draw.io Embed Mode host (pure client-side editor). */
export const DEFAULT_DRAWIO_EMBED_URL = 'https://embed.diagrams.net'

/** Plugin-settings key under `pluginSettings['drawio']` for custom embed URLs. */
export const DRAWIO_EMBED_URL_KEY = 'embedUrl'

/** Minimal valid diagram seeded when opening an empty `.drawio` / `.dio` file. */
export const EMPTY_DRAWIO_XML = '<mxfile><diagram name="Page-1"><mxGraphModel/></diagram></mxfile>'

export interface DrawioEmbedTarget {
  /** Strict postMessage origin (`https://embed.diagrams.net` or self-hosted). */
  origin: string
  /** Full iframe `src` URL with Embed Mode query parameters. */
  src: string
}

export type DrawioInboundMessage
  = | { event: 'init' }
    | { event: 'load' }
    | { event: 'autosave', xml: string }
    | { event: 'save', xml: string }
    | { event: 'exit' }

/**
 * Validate and decorate a configured draw.io embed URL.
 *
 * Blank or non-string values fall back to {@link DEFAULT_DRAWIO_EMBED_URL}.
 * Non-HTTP(S) schemes (such as `javascript:` or `data:`) and malformed URLs
 * return `null` so the viewer refuses to mount an unsafe iframe.
 */
export function resolveDrawioEmbedTarget(configured: unknown, dark: boolean): DrawioEmbedTarget | null {
  const raw = typeof configured === 'string' && configured.trim() !== ''
    ? configured.trim()
    : DEFAULT_DRAWIO_EMBED_URL

  let url: URL
  try {
    url = new URL(raw)
  }
 catch {
    return null
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:')
return null

  url.searchParams.set('embed', '1')
  url.searchParams.set('proto', 'json')
  url.searchParams.set('spin', '1')
  if (!url.searchParams.has('ui'))
url.searchParams.set('ui', 'min')
  url.searchParams.set('dark', dark ? '1' : '0')
  url.searchParams.set('noExitBtn', '1')
  url.searchParams.set('saveAndExit', '0')
  url.searchParams.set('libraries', '1')
  url.searchParams.set('modified', 'unsavedChanges')

  return {
origin: url.origin,
src: url.toString(),
}
}

/** Seed a blank diagram when a file has no non-whitespace bytes yet. */
export function normalizeDrawioXml(content: string): string {
  return content.trim() === ''
? EMPTY_DRAWIO_XML
: content
}

/** Parse one inbound JSON `postMessage` payload from the draw.io iframe. */
export function parseDrawioMessage(raw: unknown): DrawioInboundMessage | null {
  if (typeof raw !== 'string' || raw === '')
return null
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  }
 catch {
    return null
  }
  if (parsed === null || typeof parsed !== 'object')
return null
  const record = parsed as Record<string, unknown>
  switch (record.event) {
    case 'init':
      return { event: 'init' }
    case 'load':
      return { event: 'load' }
    case 'exit':
      return { event: 'exit' }
    case 'autosave':
      return typeof record.xml === 'string'
? { event: 'autosave', xml: record.xml }
: null
    case 'save':
      return typeof record.xml === 'string'
? { event: 'save', xml: record.xml }
: null
    default:
      return null
  }
}

/** Encode a `load` command sending XML bytes to the draw.io iframe. */
export function encodeDrawioLoad(xml: string, title: string): string {
  return JSON.stringify({
    action: 'load',
    xml: normalizeDrawioXml(xml),
    autosave: 1,
    title,
  })
}

/** Encode a `status` command synchronizing dirty/save state in draw.io. */
export function encodeDrawioStatus(message: string, modified: boolean): string {
  return JSON.stringify({
    action: 'status',
    message,
    modified,
  })
}
