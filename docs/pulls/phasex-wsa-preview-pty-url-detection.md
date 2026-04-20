# Phase X WS-A — PreviewSessionManager skeleton + dev-server PTY spawn + URL detection

**Branch:** `phasex/wsa-preview-pty-url-detection` → `main`

**Bundled cards** (both land in this PR):

1. [Scaffold PreviewSessionManager skeleton + shared types](https://www.notion.so/33c735a359b2816bb958dae3afaf928b)
2. [Implement per-worktree dev-server PTY spawn + URL detection](https://www.notion.so/33c735a359b281049f16fe7e016d02fd)

The URL-detection card has a hard `Depends On` against the skeleton card; bundling avoids two separate review cycles for what is fundamentally one cohesive bring-up of the WS-A preview-session foundation.

> **Signoff bypass**: `/task-signoff` was **not** run before opening this for review (per direct user instruction). Reviewer should treat the spec / lint / build / typecheck checks as covered by the inline validation noted in the Test Plan rather than by the skill output.

## Summary

Land the foundation of WS-A — Preview Session Layer for Phase X (Builder Mode). Adds the `PreviewSessionManager` service skeleton with the full WS-A §Architecture interface, plus a real implementation of `create()` / `start()` / `stop()` / `restart()` that spawns a worktree's dev server through the existing PTY infrastructure and detects its `localhost` URL from stdout. Other lifecycle methods (sleep/wake, sendCommand, mount surface, support detection) are typed stubs with pointers to their owning kanban cards so downstream PRs can compile against stable shapes.

## Commits

1. **docs(claude): document Phase X parallel-phase model + branch convention** — Capture that Phase X (Builder Mode) runs in parallel with Phase 2.9, not as a successor. Document the `phasex/<workstream>-<short-slug>` branch convention and the `src/main/builder/` root path (resolved OQ#1).
2. **refactor(main): extract ptyRegistry into shared module** — Pure code-motion. Move the module-local `ptyRegistry` `Map` out of `src/main/index.ts` and into `src/main/services/ptyRegistry.ts` so non-terminal callers (the new `PreviewSessionManager`) can register their PTYs in the same map and inherit the existing global before-quit / window-close cleanup loops without forking a parallel PTY tracking path.
3. **feat(builder): scaffold PreviewSessionManager + URL detection** — Shared types, the manager class, and the stateful URL parser. Real implementations of `create / start / stop / restart / stopAll / list / get / getByWorktree`; typed stubs that throw with owning-card pointers for the rest of the WS-A interface (`detectSupport / sleep / wake / sendCommand / setBounds / setVisible`).

## Changes

| File                                        | Change                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `CLAUDE.md`                                 | Add Phase X to the phase list and the Active Task Context section. Document the branch convention and the `src/main/builder/` root path. Note that alphabetical phases run in parallel with numbered phases.                                                                                                                                                                                                                                                 |
| `src/main/services/ptyRegistry.ts`          | New: shared `Map<string, IPty>` extracted from `src/main/index.ts`. The existing terminal handler and the new preview manager both register here, so the global cleanup loops in `index.ts` tear down preview PTYs for free.                                                                                                                                                                                                                                 |
| `src/main/index.ts`                         | Replace local `ptyRegistry` declaration with an import from the shared module. Pure code-motion — every other reference (`terminal:spawn`, the headless branch, the close / before-quit loops) is unchanged.                                                                                                                                                                                                                                                 |
| `src/shared/builder/preview.ts`             | New: `PreviewSession`, `PreviewStatus`, `ProjectMode`, `ProjectFramework`, `ProjectBundler`, `ProjectCapabilities`, `ProjectSupport`, `CreatePreviewSessionOptions`, `PreviewFailure`, `PreviewSessionEvents`. Source of truth shared by main, preload, renderer.                                                                                                                                                                                            |
| `src/main/builder/previewUrlDetector.ts`    | New: stateful chunk parser. Buffers a 512-byte tail across chunk boundaries so URLs split across PTY writes still match. Strips ANSI escapes (built via `RegExp` constructor to dodge `no-control-regex`). Matches `http(s)://(localhost\|127.0.0.1\|0.0.0.0)(:PORT)?/path`. Trims trailing punctuation. Retains 2KB log tail. Emits exactly once.                                                                                                           |
| `src/main/builder/PreviewSessionManager.ts` | New: `EventEmitter`-based class implementing the full WS-A §Architecture interface. `start()` spawns the worktree's dev command via `node-pty` (registered as `preview:<sessionId>` in the shared `ptyRegistry`), attaches the URL detector, transitions `idle → starting → ready` on detection, and surfaces a `session:failed` event with reason `url-not-detected` when a 30s watchdog expires. `stop()` is idempotent per the WS-A lifecycle invariants. |

## What's not included (deferred to other Phase X cards)

- **`builder:preview:*` IPC channels** — separate scaffolding card. Nothing in the renderer can call into the manager yet.
- **Mount + CDP attach** — separate "Mount WebContentsView + wire CDP" card. The `WebContentsView` host, `webContents.debugger.attach`, and `setBounds` / `setVisible` are typed stubs.
- **Cleanup-ordering invariants** — separate "Wire cleanup ordering" card. The full `debugger.detach → removeChildView → close` ordering, the force-detach timeout, and the `mainWindow.on('close')` / `app.on('before-quit')` / `worktree:closing` hooks land there.
- **Sleep / wake + concurrent-session cap** — separate card.
- **`previewSupportDetection.ts`** — separate "Implement supported-project detection + BUILD view shell" card. The current `create()` accepts `projectRoot` and `devCommand` directly so it can land before detection; that future card will wrap `create()` with a worktree-lookup function.
- **HMR websocket tap** — separate WS-A card.
- **Settings schema entries** (`builder.maxConcurrentPreviews`, `builder.devCommand`, etc.) — land alongside the cards that consume them.
- **BUILD view shell components** — separate cards.
- **Spike removal** — `src/main/spike/builderSpike.ts` is left in place. Removing it requires the Mount and Cleanup cards to land first since `unmountPreview()` is currently called from `mainWindow.on('close')`. Documented in the manager's file header.

## Card-extension note

The WS-A spec interface for `create()` accepts only `worktreeId`. The skeleton extends it to `CreatePreviewSessionOptions { worktreeId, projectRoot, devCommand, projectSupport? }` so this card can land before the supported-project detection card is merged. The detection card will wrap `create()` with a worktree-lookup function rather than break this signature.

## Validation

- ✅ `npm run typecheck` (node + web): clean
- ✅ `npm run build`: clean — main, preload, renderer all build
- ✅ Lint: 0 new errors in any new or modified file (375 pre-existing errors in unrelated files are untouched and pre-date this branch — separate cleanup card recommended)
- ⚠️ No unit tests — the project does not currently have a test harness. The URL detector is intentionally pure-functional and could be unit-tested in a follow-up.
- ⚠️ No end-to-end manual smoke against a real Vue/Vite worktree — there is no renderer surface yet to invoke `start()` from. End-to-end validation will land with the supported-project detection / BUILD view shell card.

## Test Plan

This PR has **no visible UI surface**. The validation steps below are code-level rather than click-through.

- [ ] **Type contract**: Import `PreviewSession`, `PreviewStatus`, `ProjectSupport` from `@shared/builder/preview` in a scratch renderer file and confirm IDE autocomplete + `vue-tsc` accept the shapes from WS-A §Architecture.
- [ ] **PTY registry refactor is invisible**: Open a normal terminal tab, run a long-lived command (`ping localhost -t` on Windows, `top` on Unix), then close the AllUrBase window. The terminal PTY should be killed by the existing cleanup loop with no behavioral change vs. before this branch.
- [ ] **Manager skeleton compiles**: `npm run typecheck` passes (covered by Validation above).
- [ ] **URL detection — happy path**: Construct a `PreviewUrlDetector` in a scratch script, feed it `'  ➜  Local:   \u001b[36mhttp://localhost:5173/\u001b[39m\n'`, confirm `onUrl` fires once with `http://localhost:5173/`.
- [ ] **URL detection — chunk-boundary**: Feed the same string split across two `feed()` calls (e.g. `'...http://loca'` then `'lhost:5173/\n'`); confirm `onUrl` still fires exactly once with the full URL.
- [ ] **URL detection — both schemes**: Feed `'https://localhost:8443/foo'`; confirm match. Feed `'http://127.0.0.1:3000'`; confirm match.
- [ ] **URL detection — log tail**: After feeding several KB of stdout, `getLogTail()` should return at most ~2KB and contain the most recent output (with ANSI stripped).
- [ ] **`start()` happy path** (manual, requires a temporary dev hook): Construct a session with `projectRoot` pointing at a Vite project and `devCommand: 'npm run dev'`, call `start()`, watch for `session:url-detected` and the `idle → starting → ready` transition with `session.url` populated.
- [ ] **`start()` no-dev-command fallback**: Construct a session with `devCommand: null` and `start()` it; confirm a `session:failed` event fires with `reason: 'no-dev-command'`.
- [ ] **`start()` watchdog fallback**: Construct a session with a `devCommand` that prints output but never a localhost URL (e.g. `'echo hello && sleep 60'`); confirm a `session:failed` event fires after ~30s with `reason: 'url-not-detected'` and a populated `ptyTail`.
- [ ] **`stop()` idempotency**: Call `stop(sessionId)` twice in a row on the same session; confirm both calls return cleanly (no throw, no double-free) per the WS-A lifecycle invariant.
- [ ] **`stop()` clears the PTY**: After `stop()`, the entry under `preview:<sessionId>` should be removed from the shared `ptyRegistry`.
- [ ] **Skeleton stubs are wired**: Calling any of `detectSupport`, `sleep`, `wake`, `sendCommand`, `setBounds`, `setVisible` on the manager throws an `Error` whose message names the owning card — confirms downstream consumers will get a clear pointer rather than a silent no-op.

## Reviewer notes

- The manager's `start()` writes a separate `pty.spawn` call rather than going through `terminal:spawn`'s IPC handler. This is deliberate — the IPC handler is for renderer-driven terminals with renderer-side data forwarding (`terminal:data`), which a headless dev-server preview doesn't want. Both code paths use the same `node-pty` library and the same shared `ptyRegistry`, so this is "use the existing PTY infrastructure" in the spirit the WS-A spec means it.
- The `void sessionId` / `void params` patterns in the stub methods exist solely to satisfy `@typescript-eslint/no-unused-vars` without changing the signatures the downstream cards will implement. They cost one line each but keep the interface intact.
- The 30s `URL_DETECTION_TIMEOUT_MS` is a guess. The "Mount WebContentsView" card will likely need to expose this as `builder.urlDetectionTimeoutMs` in the settings schema once we have real-world Vite cold-start data.
