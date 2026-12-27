import type { ResolvedSidebarConfig, SidebarConfig } from './host/config.ts'
/**
 * dsh-better-sidebar host half entrypoint: exports the Cordis plugin contract
 * (`name`, `inject`, `Config`, `apply`), public package types, and wires the
 * host modules under `src/host/`.
 *
 * Every `/sidebar/*` route delegates admission to the same public Connection
 * service as the `/api` gateway (Host/Origin and browser authentication), read
 * per request. All operations are conversation-scoped.
 */
import type { Context, SidebarHttpRequest } from './shared/context-types.ts'
import { installClueAgentRead } from './clues/agent-read.ts'
import { ClueError } from './clues/error.ts'
import { installClueActions } from './clues/install-actions.ts'
import { installClueStack } from './clues/install-stack.ts'
import { createClueSessionDelivery } from './clues/session-delivery.ts'
import { createArchiveTasks } from './host/archive/archive-route.ts'
import {
  Config,

  resolveSidebarConfig,

} from './host/config.ts'
import { createMediaCaches } from './host/media/media-cache.ts'
import { AgentOpenRegistry } from './host/routes/agent-opens.ts'
import { buildApi } from './host/routes/api-dispatch.ts'
import { mediaTypeForPath, registerSidebarRoutes } from './host/routes/http-routes.ts'
import { bindSidebarSettingsFace } from './host/settings-face.ts'
import { FS_TREES_MAX_PATHS } from './shared/fs-batch.ts'

export { Config }
export type {
  AgentCardBadgeDescriptor,
  AgentCardBadgeProps,
  BetterSidebarService,
  FileFetchStrategy,
  FileViewerDescriptor,
  FileViewerProps,
  TabComponentProps,
  TabDescriptor,
} from './client/service.ts'
export type { ResolvedSidebarConfig, SidebarConfig }
// The archive disposition helper is exercised directly by the archive specs:
// the RFC 5987 header shape is its own contract, testable without a mount.
export { contentDispositionOf } from './host/archive/archive-route.ts'
// Re-exported for consumers that referenced the read shape from the package root.
export type { SidebarReadResult } from './host/fs/fs-read.ts'
export type { SidebarFsLevel } from './host/routes/api-dispatch.ts'
/** Plugin identity for cordis.yml rows. */
export const name = 'dsh-better-sidebar'

/**
 * Row bound of one `fs.trees` batch request (a mount/refresh sends what it
 *  shows, split into cap-sized batches by the client — see `fs-batch.ts`).
 */
export { FS_TREES_MAX_PATHS }

export type { SidebarSettingsFace } from './host/settings-face.ts'

/** Services required before mounting: routes, sessions, native request admission, and tools. */
export const inject = [
  'webServer',
  'sessions',
  'connection',
  'tools',
]

export { mediaTypeForPath }
// Re-export the Context augmentation (`declare module '@deepseek-ai/cordis'`)
// so consumers `import type {} from 'dsh-better-sidebar'` and gain
// `ctx.betterSidebar`; the Context re-export below is the vendored cordis
// Context intersected with the structural service faces.
// Also re-export the service descriptor types so consumers can type their
// registerTab / registerFileViewer arguments without reaching into /client.
export type { Context } from './shared/context-types.ts'

/**
 * Plugin body: mount the fenced routes and the sidebar_open push socket.
 * @param ctx - host plugin context (webServer, sessions, connection).
 * @param config - deployment-provided limits; the Loader validates against
 * {@link Config} and fills defaults, direct callers get them from
 * {@link resolveSidebarConfig}.
 */
export function apply(ctx: Context, config?: SidebarConfig): void {
  const resolved = resolveSidebarConfig(config)
  // Connection owns both deployment trust and authentication; never infer or
  // bypass its policy from invocation flags or a copied trust list.
  // DSH 0.2.3 deleted `requestRejection`; `admit` is the only admission call and
  // it verifies credentials with the verifier registered under the NESTED
  // `connection:authentication` service (DSH 0.4 renamed the associated
  // service key from the dot form). Cordis refuses that read unless the caller
  // declares the dependency, so admission lives in the injected child fiber —
  // the only path this build supports. Never rebuild a trust list here: without
  // the provider the request fails loudly.
  /** `admit` refuses by carrying `rejection`; nothing else counts as a refusal. */
  const admitted = (verdict: unknown): boolean =>
    !(verdict !== null && typeof verdict === 'object' && 'rejection' in verdict)
  let admit: ((req: SidebarHttpRequest) => boolean) | undefined
  ctx.inject(['connection:authentication'], (providerCtx) => {
    const connection = (providerCtx as Context).connection
    const call = connection.admit
    admit = req => admitted(call.call(connection, req))
  })
  const fence = (req: SidebarHttpRequest): boolean => {
    if (admit !== undefined)
      return admit(req)
    throw new TypeError('connection admission requires the injected authentication provider')
  }

  // The model-facing open-request registry: queues `sidebar_open` requests
  // per session and pushes them to connected sidebar views over the
  // `/sidebar/ws/agent-opens` socket.
  const agentOpenRegistry = new AgentOpenRegistry()
  const settings = bindSidebarSettingsFace(ctx, agentOpenRegistry)

  // Clue collection (S1–S9): the complete stack — durable store, the built-in
  // file/GitHub/Feishu sources, the one dependency/connection runtime, the
  // first-turn context injection, the share service with its raw routes, and
  // the client's workspace lookup. Installed before the routes so the
  // dispatcher's fallback sees it; every registration owns an effect-based
  // teardown.
  const clueStack = installClueStack(ctx, { readPrefs: settings.readPrefs, fence })
  // The ONE deliberate loopback authentication exception: a fixed read-only
  // route that accepts a cookie-less local POST (the injected `curl` command)
  // after checking the real peer socket, the OS-assigned listener port, the
  // literal loopback Host, and the absence of browser/proxy headers. Every
  // other /sidebar route keeps the ordinary fence above.
  ctx.effect(
    () => installClueAgentRead(ctx, clueStack.clues),
    'dsh-better-sidebar: clue agent read route',
  )

  // One archive task table per mount: the `archive.build` / `archive.status`
  // API methods write it, the GET /sidebar/archive route reads it. Teardown
  // kills a build still running and deletes the temp files it was holding —
  // an unmounted plugin must not leave orphan archives in the OS temp dir.
  const archiveTasks = createArchiveTasks()
  // Return the teardown promise itself: Cordis awaits async disposers, and
  // closing the in-flight descriptor before the unlink is what keeps a
  // Windows temp file from becoming undeletable.
  ctx.effect(() => () => archiveTasks.dispose(), 'dsh-better-sidebar: archive task table')
  // One catalogue cache per mount: the API reads it, teardown clears it.
  const mediaCaches = createMediaCaches()
  ctx.effect(() => () => mediaCaches.catalogue.clear(), 'dsh-better-sidebar: media cache')
  const api = buildApi(ctx, resolved, settings.getSettings, archiveTasks, mediaCaches)

  // A clue operation whose target is a side conversation forks through the
  // OFFICIAL plugin's host service (`ctx.sidechat`), then prompts the child
  // through the session controller — the same two steps the official client
  // takes when a user sends the first message in a side tab. The fork records
  // the child on its source, so the hub and the Session panel list it.
  const deliverClueOperation = createClueSessionDelivery(ctx, async (payload) => {
    const sidechat = ctx.get('sidechat') as {
      fork?: (request: { sessionId: string }) => Promise<{ sessionId: string }>
    } | undefined
    if (sidechat?.fork === undefined) {
      throw new ClueError('unsupported', 'the official side conversation plugin is unavailable')
    }
    const { sessionId: childId } = await sidechat.fork({ sessionId: payload.sessionId })
    const controller = ctx.get('sessionController') as {
      prompt?: (request: {
        requestId: string
        sessionId: string
        mode: 'queue'
        content: readonly { type: 'text', text: string }[]
      }, signal: AbortSignal) => Promise<{ accepted: boolean }>
    } | undefined
    if (controller?.prompt === undefined)
      throw new ClueError('unsupported', 'the side conversation cannot be resumed')
    // The delivery layer already de-duplicated this operation by its own
    // request id, so the child prompt only needs an identity the host accepts.
    const receipt = await controller.prompt({
      requestId: crypto.randomUUID(),
      sessionId: childId,
      mode: 'queue',
      content: [
        { type: 'text', text: payload.question },
      ],
    }, new AbortController().signal)
    if (receipt.accepted !== true)
      throw new ClueError('failed', 'the side conversation did not accept the operation')
    return { childId }
  })
  installClueActions(ctx, {
    clues: clueStack.clues,
    runtime: clueStack.runtime,
    deliver: async (operation) => {
      const receipt = await deliverClueOperation({
        sessionId: operation.sessionId,
        target: operation.target,
        requestId: operation.requestId,
        prompt: operation.prompt,
        signal: operation.signal,
      })
      return { deliveryId: receipt.sessionId }
    },
  })

  registerSidebarRoutes({
    ctx,
    fence,
    api,
    archiveTasks,
    agentOpenRegistry,
    disposeOpenTools: settings.disposeOpenTools,
  })
}
