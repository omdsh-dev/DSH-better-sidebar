# Domain services

When a panel and an Agent tool need the same operation, share the operation,
not the HTTP handler. Routes parse requests, tools adapt tool input, and the
service decides what data to return. A simple health check can stay inline.

## One query, two consumers

The panel lists direct child sessions. The tool counts them. Both should see
the same children even if the filtering rules change.

Declare `export const inject = ['webServer', 'sessions']` in the plugin entry.
Activate the server with `ctx.effect(() => server(ctx), 'session:routes')`
inside `apply`. Register `app.get('/api/sessions/:parentId/children', listChildren)`
in the existing `defineWebServer` callback. See [activation](api.md#activation-with-cordis).

```ts
// src/host/service/session.ts
import { defineService, getServerContext } from 'dsh-h3/utils'
import { server } from '../server'

export const session = defineService({
  list(parentId: string) {
    const ctx = getServerContext(server)
    return ctx.sessions.list()
      .filter(item => item.header.parentSession === parentId)
      .map(({ id, header }) => ({ id, createdAt: header.createdAt }))
  },
})
```

`ctx.sessions.list()` returns live sessions, not the entire archive. Return
only the fields the panel needs. Check the caller's access to the parent
before exposing session data; a path parameter is not authorization.

```ts
// src/host/server/routes/session.ts
import { defineEventHandler, getRouterParam } from 'h3'
import { session } from '../../service/session'

export const listChildren = defineEventHandler((event) => {
  const parentId = getRouterParam(event, 'parentId')!
  return session.list(parentId)
})
```

```ts
// src/host/tools/count-children.ts (called with the current session ID)
import { session } from '../service/session'

export function countChildren(sessionId: string) {
  return session.list(sessionId).length
}
```

## Keep host access local

- Read `getServerContext(server)` inside a method, after activation. Never
  capture it at module load or pass `ctx`, `host`, or `event` through business
  signatures. Use `getServerContext<HostContext>(server)` for an existing
  project-specific context type. Verify the actual host contract and inject
  each required service; a type argument does not install it.
- This pattern assumes one active server handle. With overlapping activations,
  the handle selects the latest activation, not necessarily the request's app.
  Use separate handles for separate hosts. For request-specific settings, read
  `getServerOptions<Options>(event)` in the handler and pass only needed values.
- Infrastructure such as authentication middleware can use the event context.
  Keep it separate from domain services. Keep [GenAPI request parsing](genapi.md#handlers)
  visible in the handler.

## Organize the public methods

`defineService` checks function members in TypeScript and returns the same
object. The following are project conventions, not runtime enforcement:

- Use one named export per domain file: `session-context.ts` → `sessionContext`.
  Prefer `session.list` over `sessionService.listSessions`. Avoid parallel
  `get`/`fetch`/`read` names for the same operation. Add only methods with callers.
- Pass the values the operation needs, e.g. `list(parentId)`. Keep caches and
  single-use constants private after imports. Put private helpers below the
  service, local types in a sibling `.types.ts`, and shared types in `host/types/`.
- Group related operations by domain. Choose verbs by responsibility:

| Responsibility | Methods | Rule |
| --- | --- | --- |
| Persistence | `load`, `save`, `remove`, `list` | Own storage access and validate stored data. |
| Long-running jobs | `start`, `lookup`, `unsettled` | Return a job ID promptly; keep job state private. |
| Workflow | `create`, `checkout`, `attach` | Coordinate other operations without duplicating storage logic. |
| Read-only inference | `resolve`, `peek` | Avoid side effects; return `null` for unknown facts. |

Test both entry points with a matching child, an unrelated session and a
grandchild. Only the direct child should appear; the tool should count one.
With no children the panel should receive `[]` and the tool should count zero.
