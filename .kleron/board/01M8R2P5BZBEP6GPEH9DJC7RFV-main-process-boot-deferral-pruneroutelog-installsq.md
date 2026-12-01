---
taskId: 01M8R2P5BZBEP6GPEH9DJC7RFV
title: >-
  Main-process boot deferral: pruneRouteLog, installSquad,
  restoreLiveSpacesInMain post-window + non-blocking secretsReady
status: in-review
priority: high
labels:
  - hardening
  - perf
  - boot
workstream: WS48
workstreamId: WS48-2
dependsOn:
  - 01M8R2KPREB9G2RDBE80M7MS93
order: 2
created: '2026-12-01T05:54:19.645Z'
updated: '2026-12-01T21:01:12.308Z'
---

Spec: [[spec-codebase-hardening]] §4 Stream C → C1, bullets 4–5 (placeholder `PRF-2`, decision D7). Paired with **WS25-22**'s boot trace.

## Scope (`src/main/index.ts`)

- Move `pruneRouteLog()`, `installSquad()` and `restoreLiveSpacesInMain()` after `createWindow()`. Make sure the renderer still sees restored live spaces (WS35-18 lazy relaunch) and that Squad comes up.
- Make `initSecretsService()` non-blocking. Expose a `secretsReady` promise that only secret consumers await, so a slow Linux Keyring IPC never stalls first paint.

Depends on WS46's WS31 deletion (`HYG-2`), which removes Familiar v1 boot code from `index.ts`.

## Done when

- The packaged boot trace (WS25-22) shows the window painting before these steps run, with no long tasks >200 ms.
- Secrets consumers (providers, Squad chat tokens) still resolve.
- Lint, typecheck and tests pass.
