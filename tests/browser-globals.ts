/**
 * Browser globals for specs that pull browser-bound modules. Import this
 * FIRST in a spec file: unlike statements after imports (which vitest
 * hoists above the module body), an import statement evaluates in order,
 * so this runs before any later import's module graph (xterm's UMD wrapper
 * checks `self` and its color defaults probe `document` at evaluation time;
 * window/localStorage are only touched at runtime by the store).
 */
const g = globalThis as Record<string, unknown>

if (g.self === undefined)
  g.self = globalThis

function elementStub(): Record<string, unknown> {
  return {
    style: {},
    dataset: {},
    textContent: '',
    classList: {
      add: () => {},
      remove: () => {},
      contains: () => false,
    },
    setAttribute: () => {},
    getAttribute: () => null,
    hasAttribute: () => false,
    appendChild: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 0, height: 0 }),
    // xterm's color palette probe measures a canvas context at module load.
    getContext: () => null,
  }
}

if (g.document === undefined) {
  g.document = {
    // host-route-url.ts resolves the plugin's /sidebar/* URLs against the
    // transport base, whose fallback is `document.baseURI` when the shell
    // injected no __DSH_TRANSPORT__ (see desktop-env.ts); specs pin one
    // stable page base.
    baseURI: 'http://localhost/',
    createElement: () => elementStub(),
    createDocumentFragment: () => elementStub(),
    addEventListener: () => {},
    removeEventListener: () => {},
    defaultView: globalThis,
    body: elementStub(),
    // CodeMirror's view module probes the UA and injects styles at load;
    // the plugin's css-inline prologue probes for existing style tags.
    documentElement: elementStub(),
    head: elementStub(),
    querySelector: () => null,
    querySelectorAll: () => [],
    styleSheets: [],
  }
}

if (g.navigator === undefined) {
  g.navigator = {
    userAgent: 'node',
    platform: 'node',
    vendor: '',
    maxTouchPoints: 0,
  }
}

if (g.window === undefined) {
  g.window = {
    clearTimeout: () => {},
    setTimeout: (_fn: () => void) => 0,
    innerWidth: 1024,
    innerHeight: 768,
    getComputedStyle: () => ({
      getPropertyValue: () => '',
    }),
    // DSH 0.1.7's ui-primitives subscribes at MODULE EVALUATION time (a shared
    // scroll/resize placement effect), so a window stub without these throws
    // before any spec body runs.
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => true,
    matchMedia: () => ({
      matches: false,
      addEventListener: () => {},
      removeEventListener: () => {},
    }),
    // The store's reset-param probe reads window.location.search
    // (state.ts); nothing else in the plugin reads the URL any more.
    location: { search: '' },
  }
}

if (g.localStorage === undefined) {
  g.localStorage = {
    getItem: () => null,
    setItem: () => {},
  }
}
