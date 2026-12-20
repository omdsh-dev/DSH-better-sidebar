import type { UserConfig } from 'tsdown'
/**
 * tsdown build for dsh-better-sidebar: the host-half lib (lib/index.js, ESM node) plus the browser client
 * bundle (lib/client.js, CJS closure factory), registering with the package-name
 * id `dsh-better-sidebar` (the client-modules compose keys on the package name;
 * keep it in sync with package.json `name`).
 *
 * The bundle replicates the official DSH client-bundle preset
 * (packages/client/tsdown.client.ts) from src/client/index.tsx:
 * - externals resolve through the loader module table at runtime (the
 *   PLATFORM_MODULES seed list from apps/web's platform.ts, plus the
 *   runtime/client exemption),
 * - everything else is inlined into the bundle (xterm, clsx, ...),
 * - the purity gate rejects any other @deepseek-ai value import: cross-plugin
 *   collaboration goes through cordis services, never value imports,
 * - CSS Modules compile to hashed class maps and register CSS for activation,
 * - each artifact registers itself via window.__ModuleLoader__.load({id,
 *   factory}) with the (require) => exports CJS closure shape.
 *
 * Lazy chunks (lib/client.<name>.js): the heavy preview libraries
 * (CodeMirror, mermaid, xterm, dictionaries) build as package-local DSH
 * chunks (src/client/chunks/<name>.tsx) and register with
 * window.__ModuleLoader__.load({ id, chunk, deps, factory, meta }). The host
 * module system serves and materializes them on demand through
 * require.async; the core client.js must never statically import a chunks/
 * entry. The runtime locales module is one shared package-local chunk
 * (lib/client.locales.js) required synchronously by the main entry and the
 * UI chunks, so all of them share one locale state.
 *
 * Types ship from lib/types (tsc -p tsconfig.build.json), not from tsdown.
 */
import { readFile } from 'node:fs/promises'
import { builtinModules, createRequire } from 'node:module'
import { basename, dirname, join, relative, resolve as resolvePath, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { transform } from 'lightningcss'
import { Rolldown } from 'tsdown'
import { CLIENT_EXTERNALS, LAZY_CHUNK_NAMES, SHARED_LOCALE_CHUNK, SHARED_LOCALE_REQUIRE } from './src/shared/client-chunks.ts'

const require = createRequire(import.meta.url)

/** Node builtins must never survive into the browser module-loader factory. */
const NODE_BUILTINS = new Set([
  ...builtinModules,
  ...builtinModules.map(id => `node:${id}`),
])

/**
 * react-icons' exports map lists `require` BEFORE `import`, so the shared
 * conditionNames resolve the unshakeable CJS entry and the whole icon set
 * lands in the core bundle (~6.4 MB extra). Pin the two sets the client
 * uses to their ESM entries, which tree-shake down to the imported icons.
 */
const reactIconsRoot = dirname(dirname(require.resolve('react-icons/lib')))
const REACT_ICONS_ESM_ALIAS = {
  'react-icons/si': join(reactIconsRoot, 'si/index.mjs'),
  'react-icons/vsc': join(reactIconsRoot, 'vsc/index.mjs'),
}

/**
 * Wire/type layers a client bundle may inline (mirror of the official
 * INLINE_SAFE list): browser-safe contract surfaces with no runtime identity
 * to share. Everything else under @deepseek-ai/* is either a module-table
 * entry (external) or a leak the purity gate rejects.
 */
const INLINE_SAFE = /^@deepseek-ai\/dsh-(host-apiproxy|session|llm|tools|brand)(\/|$)/

/** Virtual-id wrapper keeping module CSS away from tsdown's own css pipeline. */
const CSS_VIRTUAL_PREFIX = '\0dsh-css:'
const CSS_VIRTUAL_SUFFIX = '.mjs'

const REPOSITORY_ROOT = fileURLToPath(new URL('.', import.meta.url))
const LOCALE_INDEX = resolvePath(REPOSITORY_ROOT, 'src/client/locales/index.ts')
const CHUNK_STYLE_META_MARKER = '/*__DSH_CHUNK_STYLE_META__*/'

/** Rebase a physical lib-relative source onto the repository-shaped URL tree. */
function browserSourcePath(source: string, sourcemapPath: string): string {
  if (!source.startsWith('.'))
    return source
  const physicalSource = resolvePath(dirname(sourcemapPath), source)
  const repositoryPath = relative(REPOSITORY_ROOT, physicalSource).split(sep).join('/')
  return `../../../${repositoryPath}`
}

/**
 * One client bundle build for a plugin id. The same src/client/index.tsx is
 * compiled twice with only the registered id and the output file name
 * differing: the official channel uses the package name (`dsh-better-sidebar`)
 * and the registry channel uses the manifest id
 * (`dsh-external/dsh-better-sidebar`).
 * @param pluginId - the `__ModuleLoader__.load({ id })` value and the
 *   data-plugin style-tag prefix of this bundle.
 * @param entryFile - the output file name under lib/.
 */
function clientBundle(pluginId: string, entryFile: string): UserConfig {
  return {
    entry: { client: 'src/client/index.tsx' },
    outDir: 'lib',
    format: 'cjs',
    platform: 'browser',
    dts: false,
    sourcemap: true,
    clean: false,
    external: [...CLIENT_EXTERNALS],
    define: {
      'process.env.NODE_ENV': JSON.stringify(process.env.NODE_ENV ?? 'production'),
      'import.meta.env.MODE': JSON.stringify(process.env.NODE_ENV ?? 'production'),
      'import.meta.env': JSON.stringify({ MODE: process.env.NODE_ENV ?? 'production' }),
      // No bundled chunk uses import.meta.resolve; keep the stub so a stray
      // reference cannot resolve to Node's loader (browser CJS has none).
      'import.meta.resolve': 'undefined',
    },
    // CJS output otherwise makes some transitive packages resolve their
    // Node entry even though this bundle runs in the browser. Keep browser
    // conditional exports authoritative for both source import() and
    // generated require() edges.
    inputOptions: {
      resolve: {
        conditionNames: [
          'browser',
          'import',
          'require',
          'default',
        ],
        alias: REACT_ICONS_ESM_ALIAS,
      },
    },
    // External wins for module-table entries; every other dependency inlines.
    noExternal: (id: string) => (CLIENT_EXTERNALS.includes(id)
      ? undefined
      : true),
    plugins: [
      purityGatePlugin(),
      sharedLocaleExternalPlugin(),
      makeCssPlugin(pluginId),
    ],
    outputOptions: {
      entryFileNames: entryFile,
      sourcemapPathTransform: browserSourcePath,
      banner: `window.__ModuleLoader__.load({ id: ${JSON.stringify(pluginId)}, deps: [${JSON.stringify(SHARED_LOCALE_REQUIRE)}], factory: (require) => {`,
      footer: `return module.exports; } });`,
      intro: 'var module = { exports: {} }; var exports = module.exports;',
      // The core entry has no dynamic imports: the chunks are built as their
      // own package-local chunk entries below. Keep this build one script so
      // it does not emit incidental split chunks.
      codeSplitting: false,
    },
  }
}

/**
 * One lazy chunk bundle: a heavy feature slice of the client built as a
 * package-local DSH chunk (lib/client.<name>.js). It is loaded only through
 * the host module system's relative `require.async` request; the core
 * bundle must never statically import the chunk entry.
 *
 * Each chunk registers itself with window.__ModuleLoader__.load({ id, chunk,
 * deps, factory, meta }) and resolves platform modules through the module
 * system's `require`, just like the main entry. Chunks that call `t()`
 * synchronously require the shared `client.locales.js` chunk, so they see
 * the same locale module instance as the core.
 *
 * CSS is not mounted by the plugin's own style layer in a chunk: the
 * registration carries a `meta` stylesheet factory, which DSH's renderer
 * installs and tears down with the chunk record. The core bundle keeps its
 * existing runtime `collectStyle` path.
 * @param name - heavy chunk name; entry src/client/chunks/<name>.tsx, output
 *   lib/client.<name>.js.
 */
function chunkBundle(name: string): UserConfig {
  const styles = new Map<string, string>()
  const usesSharedLocale = name !== 'locale'
  const chunkDeps = usesSharedLocale
    ? `deps: [${JSON.stringify(SHARED_LOCALE_REQUIRE)}], `
    : ''
  return {
    entry: { [name]: `src/client/chunks/${name}.tsx` },
    outDir: 'lib',
    format: 'cjs',
    platform: 'browser',
    dts: false,
    sourcemap: true,
    clean: false,
    external: [...CLIENT_EXTERNALS],
    define: {
      'process.env.NODE_ENV': JSON.stringify(process.env.NODE_ENV ?? 'production'),
      'import.meta.env.MODE': JSON.stringify(process.env.NODE_ENV ?? 'production'),
      'import.meta.env': JSON.stringify({ MODE: process.env.NODE_ENV ?? 'production' }),
      'import.meta.resolve': 'undefined',
    },
    inputOptions: {
      resolve: {
        conditionNames: [
          'browser',
          'import',
          'require',
          'default',
        ],
      },
    },
    noExternal: (id: string) => (CLIENT_EXTERNALS.includes(id)
      ? undefined
      : true),
    plugins: [
      purityGatePlugin(),
      sharedLocaleExternalPlugin(),
      makeCssPlugin('dsh-better-sidebar', styles),
      chunkMetaPlugin(styles),
      ...(name === 'mermaid'
        ? [
            mermaidChunkAliases(),
          ]
        : []),
    ],
    outputOptions: {
      entryFileNames: `client.${name}.js`,
      sourcemapPathTransform: browserSourcePath,
      banner: `window.__ModuleLoader__.load({ id: "dsh-better-sidebar", chunk: ${JSON.stringify(`client.${name}.js`)}, ${chunkDeps}factory: (require) => {`,
      footer: `return module.exports; }${CHUNK_STYLE_META_MARKER} });`,
      intro: 'var module = { exports: {} }; var exports = module.exports;',
      codeSplitting: false,
    },
  }
}

/**
 * The single runtime locales module shared by the core entry and the UI
 * chunks. It is a package-local DSH chunk; the main entry registration lists
 * it in `deps`, so the module system loads and registers it before the entry
 * factory runs. The UI chunks also list it in their own registration deps.
 */
function sharedLocaleChunk(): UserConfig {
  return {
    entry: { locales: 'src/client/locales/index.ts' },
    outDir: 'lib',
    format: 'cjs',
    platform: 'browser',
    dts: false,
    sourcemap: true,
    clean: false,
    external: [...CLIENT_EXTERNALS],
    define: {
      'process.env.NODE_ENV': JSON.stringify(process.env.NODE_ENV ?? 'production'),
      'import.meta.env.MODE': JSON.stringify(process.env.NODE_ENV ?? 'production'),
      'import.meta.env': JSON.stringify({ MODE: process.env.NODE_ENV ?? 'production' }),
      'import.meta.resolve': 'undefined',
    },
    inputOptions: {
      resolve: {
        conditionNames: [
          'browser',
          'import',
          'require',
          'default',
        ],
      },
    },
    noExternal: (id: string) => (CLIENT_EXTERNALS.includes(id)
      ? undefined
      : true),
    plugins: [
      purityGatePlugin(),
    ],
    outputOptions: {
      entryFileNames: SHARED_LOCALE_CHUNK,
      sourcemapPathTransform: browserSourcePath,
      banner: `window.__ModuleLoader__.load({ id: "dsh-better-sidebar", chunk: ${JSON.stringify(SHARED_LOCALE_CHUNK)}, factory: (require) => {`,
      footer: 'return module.exports; } });',
      intro: 'var module = { exports: {} }; var exports = module.exports;',
      codeSplitting: false,
    },
  }
}

/** A rolldown plugin as tsdown's config accepts it (contextual `this` for load/resolveId). */
type BuildPlugin = NonNullable<UserConfig['plugins']>

/**
 * Mermaid-chunk-only alias: pin uuid's BROWSER entry. The mermaid core
 * (mindmap definition) imports the bare `uuid` specifier, which rolldown
 * resolves to uuid's node entry — its dist-node modules import
 * `node:crypto` and trip the client purity gate. The browser entry
 * (uuid/dist/index.js, Web Crypto based) carries no Node builtins, so alias
 * the specifier there instead of special-casing the gate. Resolved relative
 * to mermaid's own dependency tree (pnpm/npm layout agnostic).
 */
function mermaidChunkAliases(): BuildPlugin {
  const uuidBrowserEntry = resolvePath(
    dirname(require.resolve('uuid/package.json', {
      paths: [
        dirname(require.resolve('mermaid/package.json')),
      ],
    })),
    'dist/index.js',
  )
  return {
    name: 'dsh-mermaid-uuid-browser-alias',
    resolveId(source: string) {
      if (source === 'uuid')
        return uuidBrowserEntry
      return null
    },
  }
}

/**
 * Keep exactly ONE ClueError class in the process.
 *
 * The public `./clues` artifact is a separate tsdown build (and therefore a
 * separate module instance at runtime). The host bundle imports the same
 * source modules, so without a rewrite it would inline a second copy of
 * `ClueError` — and every `instanceof` check (the service's error
 * normalization and wire.ts's writeError) would fail for a ClueError thrown by
 * an external source plugin, silently degrading auth-required/conflict/… to
 * "failed" or 500 internal.
 *
 * Only the ERROR module is externalized onto `./clues.js` (a relative import
 * resolved inside lib/, i.e. the same module instance as
 * `dsh-better-sidebar/clues`). It is reached through two spellings: the
 * root-level `./clues/error.ts` (wire.ts) and the sibling `./error.ts`
 * re-exported by `src/clues/types.ts`; both must be rewritten. The rest of the
 * clue code is inlined into the host bundle on purpose: it shares the host's
 * `fs-tree` / `fs-read` / `fs-search` module state, so a host-side write
 * invalidates the same directory cache the clue listing reads, and a clue save
 * invalidates the same cache the explorer reads. Externalizing the whole clue
 * entry would give the two artifacts separate cache copies (and only the
 * error identity needs to be shared).
 */
function cluesSharedError(): BuildPlugin {
  const clueErrorPath = resolvePath(REPOSITORY_ROOT, 'src/clues/error.ts')
  return {
    name: 'dsh-clues-shared-error',
    resolveId(source: string, importer: string | undefined) {
      if (importer === undefined || !source.startsWith('.'))
        return null
      if (resolvePath(dirname(importer), source) === clueErrorPath) {
        return { id: './clues.js', external: true }
      }
      return null
    },
  }
}

/** The shared client-bundle purity gate (see the clientBundle doc). */
function purityGatePlugin(): BuildPlugin {
  return {
    name: 'dsh-client-bundle-purity',
    resolveId(source: string) {
      if (NODE_BUILTINS.has(source)) {
        throw new Error(
          `client bundle purity: Node builtin "${source}" cannot run in the browser module table — `
          + 'select the dependency browser export or add an explicit browser implementation',
        )
      }
      if (!source.startsWith('@deepseek-ai/'))
        return null
      if (CLIENT_EXTERNALS.includes(source))
        return null // platform module: external wins
      if (INLINE_SAFE.test(source))
        return null // wire/type layer: inline is the point
      throw new Error(
        `client bundle purity: "${source}" is not a platform module (CLIENT_EXTERNALS) and not an inline-safe wire layer — `
        + 'cross-plugin value imports are forbidden; collaborate through cordis services (type-only imports are erased and never reach this gate)',
      )
    },
  }
}

/**
 * Resolve the locales runtime module to the package-local shared chunk
 * instead of inlining it into every bundle that calls `t()`. The module
 * system serves `require('./client.locales.js')` from the package's chunk
 * registration, so the core and all UI chunks share one module instance.
 */
function sharedLocaleExternalPlugin(): BuildPlugin {
  return {
    name: 'dsh-shared-locale',
    resolveId(source: string, importer: string | undefined) {
      if (importer === undefined || !source.startsWith('.'))
        return null
      if (resolvePath(dirname(importer), source) === LOCALE_INDEX)
        return { id: SHARED_LOCALE_REQUIRE, external: true }
      return null
    },
  }
}

/**
 * Insert a chunk registration's `meta` stylesheet factory. The footer
 * carries {@link CHUNK_STYLE_META_MARKER}; replacing it after Rollup has
 * seen every module in the chunk leaves one stylesheet entry per emitted
 * CSS file, with the deferred `text` producer DSH's renderer expects.
 */
function chunkMetaPlugin(styles: Map<string, string>): BuildPlugin {
  return {
    name: 'dsh-chunk-style-meta',
    buildStart() { styles.clear() },
    renderChunk(code) {
      const output = new Rolldown.RolldownMagicString(code)
      const marker = code.indexOf(CHUNK_STYLE_META_MARKER)
      if (marker < 0)
        throw new Error('tsdown: chunk style metadata marker is missing')
      const resources = [...styles].map(([path, css]) =>
        `${JSON.stringify(path)}: { text: () => ${JSON.stringify(css)} }`).join(', ')
      const meta = styles.size === 0
        ? ''
        : `, meta: () => ({ stylesheets: { ${resources} } })`
      output.overwrite(marker, marker + CHUNK_STYLE_META_MARKER.length, meta)
      return output
    },
  }
}

/**
 * Name a stylesheet the way DSH's module metadata expects: source files keep
 * their repository path, dependency styles resolve to
 * `node_modules/<package>/<relative>` instead of leaking the pnpm store and
 * version.
 */
function styleResourcePath(fileId: string): string {
  const repositoryPath = relative(REPOSITORY_ROOT, fileId).split(sep).join('/')
  if (!repositoryPath.startsWith('node_modules/'))
    return repositoryPath
  const segments = fileId.split(sep)
  const lastNodeModules = segments.lastIndexOf('node_modules')
  return [
    'node_modules',
    ...segments.slice(lastNodeModules + 1),
  ].join('/')
}

/**
 * The shared CSS-inline virtual-module plugin.
 *
 * Without `styles`, CSS is emitted as the runtime `collectStyle` calls the
 * main bundle mounts itself. With a `styles` map (the package-local chunk
 * builds), CSS is collected at build time and emitted in the registration's
 * `meta` factory, which DSH's renderer installs and tears down with the
 * chunk record.
 */
function makeCssPlugin(pluginId: string, styles?: Map<string, string>): BuildPlugin {
  const emitStyle = (fileId: string, css: string): string => {
    if (styles !== undefined) {
      const path = styleResourcePath(fileId)
      // Source CSS is owned by the core bundle. Lazy chunks duplicate shared
      // source modules (and their CSS class maps), but installing a second
      // copy late would reorder the cascade and override core rules. Only
      // dependency CSS that the core does not own (for example xterm) rides
      // the chunk metadata.
      if (!path.startsWith('src/'))
        styles.set(path, css)
      return ''
    }
    return [
      'import { collectStyle } from "dsh-sidebar:styles";',
      `collectStyle(${JSON.stringify(`${pluginId}/${basename(fileId)}`)}, ${JSON.stringify(css)});`,
    ].join('\n')
  }
  return {
    name: 'dsh-css-inline',
    resolveId(source: string, importer: string | undefined) {
      if (source === 'dsh-sidebar:styles')
        return join(REPOSITORY_ROOT, 'src/client/shell/styles.ts')
      if (!source.endsWith('.css'))
        return null
      // Relative/absolute paths resolve against the importer; bare
      // specifiers (e.g. '@xterm/xterm/css/xterm.css') resolve from the package.
      let abs: string
      if (source.startsWith('.') || source.startsWith('/') || /^[A-Z]:[\\/]/i.test(source)) {
        const physicalImporter = importer?.startsWith(CSS_VIRTUAL_PREFIX)
          ? importer.slice(CSS_VIRTUAL_PREFIX.length, -CSS_VIRTUAL_SUFFIX.length)
          : importer
        abs = physicalImporter === undefined
          ? source
          : resolvePath(dirname(physicalImporter), source)
      }
      else {
        abs = require.resolve(source)
      }
      return CSS_VIRTUAL_PREFIX + abs + CSS_VIRTUAL_SUFFIX
    },
    async load(virtualId: string) {
      if (!virtualId.startsWith(CSS_VIRTUAL_PREFIX))
        return null
      const fileId = virtualId.slice(CSS_VIRTUAL_PREFIX.length, -CSS_VIRTUAL_SUFFIX.length)
      this.addWatchFile(fileId)
      const source = await readFile(fileId)
      // CSS Modules (x.module.css) become hashed class maps; plain css
      // (xterm's stylesheet) is inlined verbatim.
      if (fileId.endsWith('.module.css')) {
        const { code, exports: cssExports } = transform({
          filename: fileId,
          code: source,
          cssModules: { pattern: `[hash]_[local]` },
          minify: true,
        })
        // Composition lives in the exports, not the generated CSS. Importing
        // dependency maps also injects their styles before this module's rules.
        const dependencies = new Map<string, string>()
        const entries = Object.entries(cssExports ?? {}).map(([local, exp]) => {
          const names = [
            JSON.stringify(exp.name),
            ...exp.composes.map((reference) => {
              if (reference.type !== 'dependency')
                return JSON.stringify(reference.name)
              let dependency = dependencies.get(reference.specifier)
              if (dependency === undefined) {
                dependency = `composed${dependencies.size}`
                dependencies.set(reference.specifier, dependency)
              }
              return `${dependency}[${JSON.stringify(reference.name)}]`
            }),
          ]
          return `${JSON.stringify(local)}: [${names.join(', ')}].join(' ')`
        })
        return [
          ...[...dependencies].map(([specifier, name]) => `import ${name} from ${JSON.stringify(specifier)};`),
          emitStyle(fileId, code.toString()),
          `export default {${entries.join(', ')}};`,
        ].join('\n')
      }
      return [
        emitStyle(fileId, source.toString('utf8')),
        'export default "";',
      ].join('\n')
    },
  }
}

export default [
  {
    entry: { index: 'src/index.ts' },
    outDir: 'lib',
    format: ['esm'],
    platform: 'node',
    target: 'es2024',
    fixedExtension: false,
    dts: false,
    // clean stays off: the build script removes lib/ wholesale before tsc, so
    // a tsdown clean here would wipe the lib/types declarations tsc just
    // emitted (and `watch` must never touch them).
    clean: false,
    // Share the clue ERROR class with the published `./clues` artifact
    // instead of inlining a second copy; the rest of the clue code stays
    // inlined so it shares the host's fs module state (see cluesSharedError).
    plugins: [
      cluesSharedError(),
    ],
  },
  // Public clue entry (package subpath `./clues`): the node-only host vocabulary
  // + service + built-in local source other plugins register against. It is a
  // separate artifact so a consumer never has to load the whole sidebar host.
  {
    entry: { clues: 'src/clues/index.ts' },
    outDir: 'lib',
    format: ['esm'],
    platform: 'node',
    target: 'es2024',
    fixedExtension: false,
    dts: false,
    clean: false,
  },
  // Official profile channel: bundle id = package name (package.json `name`).
  clientBundle('dsh-better-sidebar', 'client.js'),
  // Single locales runtime module required synchronously by the entry and
  // the UI chunks (the core entry's registration lists it in `deps`).
  sharedLocaleChunk(),
  // Heavy feature chunks served by DSH's package-local chunk route and
  // loaded through the module system's require.async.
  ...LAZY_CHUNK_NAMES.map(chunkBundle),
] satisfies UserConfig[]
