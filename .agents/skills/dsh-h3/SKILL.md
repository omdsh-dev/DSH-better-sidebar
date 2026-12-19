---
name: dsh-h3
description: Build or review DeepSeek Harness plugin routes with H3 v2 and Cordis. Use for defineWebServer, getServerContext, getServerOptions, sharing domain logic with defineService, or generating typed clients with dsh-h3/genapi.
license: MIT
compatibility: Requires Node.js, pnpm, H3 v2 and a DSH host providing webServer.
metadata:
  author: hairyf
  version: "0.0.0"
---

# dsh-h3

Use the host's `ctx.webServer`, not a standalone HTTP server. Read only the references relevant to the task.

| Task | Reference |
| --- | --- |
| Register H3 routes, handle requests, read context or options, or debug activation and cleanup | [Routing and lifecycle](references/api.md) |
| Share business logic between routes and Agent tools, access host services, or organize `defineService` methods | [Domain services](references/service.md) |
| Generate a typed client or troubleshoot path, handler, and type inference | [GenAPI](references/genapi.md) |

Run the project's type checks and relevant tests. If a client contract changes, regenerate the client and review the diff.
