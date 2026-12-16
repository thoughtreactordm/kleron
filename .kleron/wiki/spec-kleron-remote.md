---
title: 'Spec: Kleron Remote (phone access to chats and the board)'
created: '2026-10-01T02:16:55.751Z'
updated: '2026-12-16T06:24:29.000Z'
---
# Spec: Kleron Remote (phone access to chats and the board)

Workstream: proposed, not created (WS25 and WS26 are taken, so card IDs below use `R<phase>-<n>` placeholders). Status: **draft 2026-09-30, revised 2026-12-16, cards not cut.** Covers a phone app that pairs with a desktop running Kleron to read and drive chats, interact with Familiars, pick agents and models, answer permission prompts, and work the kanban board.

**Revision 2026-12-16.** Two things changed in the codebase since the draft, and together they cut the build roughly in half. Both are amended into the decisions below.

1. **The renderer can run in a browser as-is.** WS47-1 moved every channel behind `createIpcClient(ipc: IpcRendererLike)` (`src/shared/ipc/contract.ts:1259`), a five-method structural interface. No file under `src/renderer` imports `electron`; its only host dependency is `window.api` (784 references) plus `window.kleron` (14, preview only), and `window.api` is a flat object of plain functions assembled from `src/preload/domains/*`. Supplying one object backed by HTTP and SSE therefore rebuilds the whole bridge, and the real chat UI renders on the phone. This retires D6 and D9, and with them the `useRemoteBridge` composable (old R1-1, R1-2).
2. **ntfy already ships.** WS37-25 built `familiar.notify.needsYou/brief/done/stuck` on `src/main/services/notifications/ntfy.ts`, and ntfy has an Android app. This retires the VAPID and `web-push` work (old R2-3).

The client is now a **Capacitor** app rather than a bare PWA (D16), which moves device auth off cookies (D11) and splits the origin (D4). The shim's breadth also moves the security boundary: a channel allowlist in the gateway, not the narrowness of a hand-written intent set (D15). Because the client imports the renderer directly, it lives in this repo as `src/remote/` rather than getting its own (D12, with the reasoning in §3.7).

**Still open:** this remains a draft with no cards cut. The R0 decision criterion in §6 is unchanged and still governs whether R1 happens at all.

## 1. Premise

From a phone, you should be able to check on and drive the agents running on your desktop: see that a turn has finished or is waiting on a permission prompt, answer it, send the next message, and move a card. Today the only path is Claude Code's own Remote Control (§9), which covers a single Claude PTY session and can't see Kleron's chats, other brands or the board.

Alternatives considered:

| Option | Why not |
|---|---|
| Claude Remote Control (`claude --remote-control`) | Claude only, one terminal session, no Kleron chat history, board or permission cards. It stays a separate, complementary feature. |
| SSH plus tmux, or VNC, from the phone | No usable mobile UI. |
| Hosted relay that Kleron runs | Puts a cloud service in the core shell, against golden rule 3. It stays a possible later transport (§8). |
| Native Android client (Kotlin/Compose), or Flutter / React Native | *Added 2026-12-16.* Rejected. It reimplements 58 chat components plus markdown-it, Shiki, KaTeX, Mermaid, the diff and tool cards and `FamiliarAvatar`, in a stack where the Nuxt UI theme tokens don't exist — a fork of the design system, maintained twice, against golden rule 1. The finding above means a web client is not a lookalike: it runs Kleron's own components. |
| Discord, through the Familiar connector | *Added 2026-12-16.* Already built and already native on a phone (`squadConnector.ts`, `connectors/discord/{gateway,rest}.ts`: per-Familiar webhooks, asks with buttons calling the same `actOnAsk`). It carries no chats and looks nothing like Kleron, so it is a stopgap for the Familiar half and a cheap way to test R0's criterion, not the answer. |
| ~~**Desktop-served PWA over Tailscale**~~ | ~~**Chosen.**~~ *Amended 2026-12-16:* the transport is unchanged and still chosen; the client is a **Capacitor** app over the same tailnet gateway (D16). No third-party server, uses the identity and TLS the user's tailnet already provides, and is off unless turned on. |

## 2. Locked decisions (proposed)

| # | Decision | Choice |
|---|---|---|
| D1 | Transport | **Tailscale only for v1.** The gateway listens on `127.0.0.1` and `tailscale serve` exposes it to the tailnet over HTTPS (`<host>.<tailnet>.ts.net`). The gateway never binds a LAN or public interface. Plain-LAN mode is out: an `http://192.168…` origin isn't a secure context, so a web client couldn't install a service worker or receive push. *Amended 2026-12-16:* **Android first.** iOS is deferred, which removes the background-SSE and home-screen-install caveats in §7 from v1's scope. A Capacitor app rides the Tailscale Android VPN exactly as Chrome does, so the transport is unaffected by D16. |
| D2 | Never public | **Refuse to run behind Tailscale Funnel.** If `tailscale serve status` shows Funnel on the gateway port, stop the gateway and say why. |
| D3 | Wire protocol | **JSON over HTTPS for requests, Server-Sent Events for the event stream.** SSE needs no new dependency (there is no `ws` in `package.json`), passes through `tailscale serve` unchanged, and reconnects with `Last-Event-ID`. |
| D4 | Hosting | ~~**The gateway serves the PWA itself**, so the app and the API share one origin.~~ There's one paired client per desktop; a multi-desktop hub is in the backlog. *Amended 2026-12-16:* with D16 the client is **bundled in the app**, served from `https://localhost` by Capacitor, so the app and the API are **separate origins** and every call is cross-origin. The gateway still serves the same build over HTTP for development in desktop Chrome (§6, R0-5), where the origins do coincide. The consequence for auth is D11. |
| D5 | Reads | **Reads come straight from main-side services:** `ChatDatabase` (the same reads as `chat:listConversationSummaries` and `chat:getMessages`, `src/main/ipc/chatDbHandlers.ts:48-87`), `KanbanService`, `WikiService`. None of them needs the renderer. |
| D6 | Chat mutations | ~~**Chat mutations are relayed to the renderer as intents** and run through the same store actions the desktop UI uses (§3.3).~~ *Amended 2026-12-16, superseded by the shim:* there are no intents. The phone **runs the renderer**, so a send is the ordinary store action executing on the device, and `parser:event` arrives over SSE into the usual `streamIngest` path. The draft's reasoning still holds and is in fact why the shim works: the renderer must be the one to turn `parser:event` into `ChatMessage` rows, and now it is, on the phone. One state machine, every brand, no second implementation to keep in step. The desktop window no longer has to be open for chat control (§7). |
| D7 | Board mutations | **Board mutations call `KanbanService` directly in main**, as the `kleron_kanban_*` MCP tools do (`src/main/kleron-tools/kanban.ts`). The renderer catches up through `KanbanWatcher`'s `kanban:changed`. |
| D8 | Live events | **The gateway taps broadcasts in main with `onBroadcast`** (`src/main/services/windowBroadcast.ts:11`), the same tap `TurnJournal` and `LocalAgentExecutor` use, and forwards `parser:event` and `kanban:changed` to subscribed devices. No new emitters. |
| D9 | Live rendering | ~~**The phone draws a simplified live view of a running turn** from raw `StreamEvent`s~~ *Amended 2026-12-16, superseded by the shim:* the phone runs the real aggregator and the real components, so a running turn renders exactly as it does on the desktop. Nothing moves to `src/shared/`, and the §7 risk "thin live view" is withdrawn. |
| D10 | Scope of control | **Remote can:** read chats, send to a chat, start a chat with an agent, model and effort, interrupt, answer permission prompts, read the wiki, and create, move and edit cards. **Remote can't:** use terminals, edit files, run git, change settings, raise a chat's permission mode, or switch the open project. *Amended 2026-12-16, S7 — the Familiar actions `control` grants, which this row left implicit:* answer a **Needs you** (`squad:act-ask`, `squad:act-asks`), answer a routing question (`squad:answer-route`), and a stuck job's three ways out — **retry** with a free-text hint (`squad:retry-job`), **send back to To do** (`squad:stuck-to-todo`) and **stop** (`squad:stop-job`), plus **pause the queue** (`squad:pause`). The free-text hint is the one place a phone puts arbitrary text into an agent's prompt; it is the same field the desktop card has, and it reaches the same place. Deliberately **not** granted: `squad:take-over` and `squad:cancel-job`, which want the desk. |
| D11 | Pairing and auth | **Pair by QR code, then use one token per device** (§3.2). Each device has a scope, `read` or `control`, and can be revoked on its own. *Amended 2026-12-16:* the token is a **bearer token in an `Authorization` header**, held in the Android keystore, **not** an `HttpOnly` cookie. D4's split origin means a cookie wouldn't be sent cross-origin at all; a bearer token is also not ambient the way a cookie is, so the `Origin`-match CSRF guard in §3.2 has nothing left to defend and is dropped. Decide this before R0-3 is built, not after. *Amended 2026-12-16, S6:* **R0 pairing hands out `read`.** `control` is the larger decision and wants its own choice in the pairing card; a phone that can read every chat in the project is already the useful half, and it is the half whose blast radius is bounded. The settings tab pairs at `read` until that card exists. |
| D12 | Isolation | **Self-contained module `src/main/remote/`**, started only when `remote.enabled` is on. Nothing in core imports it. It's off by default and requires Advanced (`tier: { min: 'advanced' }`). *Amended 2026-12-16:* the client lives in `src/remote/` **in this repo, not its own**, with its own standalone Vite config (not a fourth `electron.vite.config.ts` target) and a committed Capacitor project. It imports `src/shared/`, `src/preload/domains/*` and `src/renderer/` — one direction only. Nothing under `src/main/`, `src/preload/` or `src/renderer/` imports `src/remote/`. See §3.7 for why one repo. |
| D13 | Project | **The gateway serves the PM root that is currently open** (main's `projectState`). The phone shows the project name and follows desktop project switches; it can't switch projects itself. |
| D14 | Naming | **The existing feature is relabelled "Claude Remote Control"** in its UI so it isn't confused with Kleron Remote. |
| D15 | What the shim may reach | *Added 2026-12-16.* **A channel allowlist in the gateway is the security boundary.** A generic shim would otherwise expose the entire contract — `fs:*` writes, `terminal:*`, `git:*`, settings — to a paired phone. D10's scope list stops being a consequence of hand-written intents and becomes an explicit allowlist over `IpcInvokeMap`, `IpcSendMap` and `IpcEventMap`, with `control` and `read` subsets. Default deny: a channel absent from the list is a 403. `src/preload/__tests__/contract.test.ts` already enumerates every channel, so the test in §10 is cheap. Build this in R0-2, before pairing exists. *Amended 2026-12-16, S5:* the test does **not** fail on a new channel — default deny means a new channel is simply unreachable, which is the safe outcome and not worth a failing build. What it does fail on: a channel in a list that no longer exists in the contract, a denied prefix that something in a list matches, an overlap between the `read` and `control` lists, and any of the named write channels (settings, deletes, `squad:take-over`) appearing in either. |
| D16 | Client shell | *Added 2026-12-16.* **Capacitor, not a bare PWA.** Same bundle and same shim, in a native shell: FCM, the Android back button, keyboard insets, share-target intents, secure storage, biometrics, haptics, status-bar theming. It keeps every bit of the reuse in finding 1, which a native or Flutter client would throw away (§1). A TWA was considered and rejected as an icon and nothing else. Wrap **last** (§6): the shim is debugged in desktop Chrome, not through an Android WebView. |

## 3. Design

### 3.1 Gateway (`src/main/remote/RemoteGateway.ts`)

- A Node `http` server on `127.0.0.1:<remote.port>`, the same pattern as `KleronMcpService` (`src/main/services/KleronMcpService.ts:305-327`) but a separate server with its own auth. The port is fixed (default `47821`, configurable) so the `tailscale serve` mapping stays stable.
- **Tailscale setup:** on enable, find the `tailscale` CLI with the WS22 executable resolver and read `tailscale serve status --json`. If the HTTPS port is free, add `tailscale serve --bg --https=<remote.httpsPort> http://127.0.0.1:<remote.port>`. Never overwrite an existing serve entry: if the port is taken, report it and let the user choose another. Disable removes only the entry Kleron added. If Tailscale is missing or logged out, the gateway stays off and the settings tab says what to do. The exact CLI flags and JSON shape must be verified in R0-1 before code depends on them.
- **Tailscale identity:** `tailscale serve` adds `Tailscale-User-Login` to proxied requests. Optionally (`remote.pinTailnetUser`) the gateway rejects requests whose login differs from the one recorded at pairing. This is defence in depth, not the main auth.
- **R0-1 answers (checked against the Tailscale docs 2026-12-16, not yet against a live tailnet):** `--bg` keeps a serve config running until it is disabled. Only `http://127.0.0.1` targets are supported for proxies, which matches the loopback bind above. Serve **strips** the identity headers from incoming requests before proxying, so `Tailscale-User-Login` cannot be spoofed **through Serve**. *Amended 2026-12-16, S8:* that is narrower than it first reads. Serve speaks for requests that arrive through Serve; any process already on the machine can open `127.0.0.1:<remote.port>` directly and set the header to whatever it likes. So `pinTailnetUser` stops a tailnet peer impersonating the owner, and stops nothing local — which is the right shape, because a local process that can reach the port can also read `devices.json`'s directory and has easier things to do than forge a header. For the gateway to tell the two apexes apart it has to check what Serve sets and a direct caller cannot forge: **the `Host` header must match the tailnet name** Serve proxies for, and a request whose `Host` is `127.0.0.1` or `localhost` is a direct one, so its identity header is ignored rather than trusted. That check is R0-3's, alongside pairing. The status JSON shape and Funnel detection are **still unverified** and remain R0-1's job; the caveat below stands for those.
- **Static files:** serves the built client from `out/remote/` — for development in desktop Chrome, and as the update channel if the Capacitor shell later loads a served bundle. The shipped Android app bundles its own copy (D4).
- **Lifecycle:** starts and stops with `remote.enabled`. It also stops on Funnel detection (D2), on "Remote: Disconnect all devices", and on app quit.

### 3.2 Pairing and devices

1. Desktop: "Remote: Pair device" opens a modal with a QR code, reusing the `qrcode` rendering in `RemoteControlModal.vue`. The QR encodes `https://<host>.ts.net:<port>/pair#<code>`. The code is 128 random bits, single use, valid for 2 minutes, and sits in the URL fragment so it never reaches a log. The modal also offers the scope (`read` or `control`), defaulting to `control`.
2. Phone: the pairing page POSTs the code and a device name. The gateway issues a 256-bit device token and stores only its SHA-256 hash, along with name, scope, creation time, last seen and the tailnet login, in `userData/remote/devices.json`. Hashes aren't secrets, so this file doesn't need `SecretsService`. *Amended 2026-12-16 (D11):* the token is returned in the response body and the app keeps it in the **Android keystore**, then sends it as `Authorization: Bearer <token>`. ~~It is set as an `HttpOnly; Secure; SameSite=Strict` cookie.~~ A cookie would not be sent at all from Capacitor's `https://localhost` origin (D4).
3. Each request is checked for the token hash, the device's scope, and **the channel against D15's allowlist**. ~~and an `Origin` that matches the gateway origin (CSRF guard)~~ — *dropped 2026-12-16:* a bearer token isn't ambient, so there is no cross-site request to forge. A wrong pairing code rate-limits further pairing attempts.
4. Settings › Remote lists devices with last-seen times, and each one has a Revoke button. Revoking ends that device's SSE stream immediately.

### 3.3 The IPC shim (replaces the chat relay)

*Rewritten 2026-12-16. The draft's `remote:intent` relay and `useRemoteBridge` are dropped (D6, D9); the reasoning that led to them is preserved in D6 because it is why this works.*

The phone runs the renderer. The only thing that changes is what sits under `window.api`.

- **One object, five methods.** `createIpcClient` takes `IpcRendererLike` structurally (`src/shared/ipc/contract.ts:1259`): `invoke`, `send`, `sendSync`, `on`, `removeListener`. The client supplies an HTTP/SSE implementation — `invoke` and `send` become `POST /rpc`, `on` and `removeListener` become subscriptions on the one `GET /events` stream — and then re-runs the **existing** preload assembly (`src/preload/domains/*`, spread flat exactly as `src/preload/index.ts` does) to produce `window.api`. No domain module changes.
- **Every call is checked against D15's allowlist** in the gateway, by channel and by device scope. Default deny.
- **`sendSync` has no async escape**, and four channels use it (`IpcSendSyncMap`). Each needs its own answer:
  - `platform:windowsBuild` and `diagnostics:enabled` are read once at preload init (`src/preload/index.ts:26,34`). Inline both into the served HTML, or into the bundle's config for the Capacitor build. `windowsBuild` is only consumed by xterm's `windowsPty` option, which the mobile shell doesn't mount, so any value will do.
  - `diag:reportSync` (`src/preload/domains/system.ts:77`) is a diagnostics write whose boolean return is advisory. The shim fires it as a normal async `send` and returns `true`.
  - ~~`store:setSync` is a settings write. The shim queues it and returns `{ ok: true }` optimistically; the real result arrives on the settings broadcast the renderer already listens to.~~ *Amended 2026-12-16, S1:* `store:` is a **denied prefix** in the allowlist (D15) — the phone writes no desktop state — so there is nothing to queue. The shim answers `{ ok: false, error: 'remote' }` locally, with no round trip. Its one caller is `stores/wellbeing.ts:427`, a best-effort flush inside a `try`/`catch` on dispose, and the phone's own focus time is not the desktop's wellbeing record anyway.
- **`window.kleron` is stubbed.** 14 references, all preview, and preview is out of scope (D10). The stub rejects.
- **What this does *not* give you.** The renderer's stores assume a desktop. `stores/layout`, the Dockview grid and the panel system stay out of the mobile shell (§3.5); `ChatToolCard` reads `stores/layout`, so it needs the store present-but-inert or a small guard. Expect a handful of similar guards — this is the known cost of the approach and the main unknown in the estimate.
- **Per-conversation accessors still apply.** The mobile shell addresses chats by id with the `*For(convId)` accessors, never the focused projections (`chatStore.messages`, `isStreaming`). A conversation evicted by WS20-10's LRU hydrates on open through the ordinary path.
- A remote send is still marked as from a device (`origin: { deviceId, name }` on the user message part) so the desktop chat shows "via <device>".
- **New chats** use the project's default permission mode and the active experience mode's bounds (WS24). The phone can't choose Auto or bypass modes.
- **Desktop window closed:** no longer a limitation for chat (D6). Reads, chat control and board actions all work against main alone, because nothing is relayed through the desktop renderer any more.

### 3.4 API sketch

| Method | Path | Scope | Backing |
|---|---|---|---|
| GET | `/api/session` | read | device, scope, desktop name, open project, gateway version |
| GET | `/api/chats` | read | `listConversationSummaries` |
| GET | `/api/chats/:id/messages?before&limit` | read | `getMessages` |
| POST | `/rpc` | both | *Added 2026-12-16.* The shim's `invoke`/`send`, `{ channel, args }`, checked against D15's allowlist. This replaces the four chat intent routes and `/api/agents` below, which are struck through. |
| ~~POST~~ | ~~`/api/chats`, `/api/chats/:id/{send,interrupt,permission}`~~ | ~~control~~ | ~~intents~~ — superseded by `/rpc` |
| ~~GET~~ | ~~`/api/agents`~~ | ~~read~~ | ~~intent `listAgents`~~ — superseded by `/rpc` |
| GET | `/api/board`, `/api/cards/:id` | read | `KanbanService` |
| POST/PATCH | `/api/cards`, `/api/cards/:id`, `/api/cards/:id/move` | control | `KanbanService` |
| GET | `/api/wiki?q=`, `/api/wiki/:name` | read | `WikiService` (read only) |
| GET | `/api/events` | read | SSE: `stream` (subscribed chats only), `permission` (all chats), `turn-end`, `board-changed`, `desktop` (project switched, window closed) |

The request and response types live in `src/shared/remote/types.ts` so the gateway and the client share them.

*Amended 2026-12-16:* the `/api/*` read routes are kept only where something other than the renderer consumes them — the pairing page and health checks. Everything the app itself does goes through `/rpc` and `/events`, because that is what `window.api` is. Reads listed above as "straight from main-side services" (D5) are reached the same way the desktop reaches them, through their existing channels; D5's point stands, which is that none of them needs the desktop renderer.

### 3.5 Client (`src/remote/`)

*Rewritten 2026-12-16 (D16). The draft assumed renderer components couldn't be reused; finding 1 says they can.*

- Vue 3, `@nuxt/ui` and Tailwind, its own Vite config, built into `out/remote/`. ~~It imports only `src/shared/`; renderer components depend on `window.api`, so they can't be reused directly.~~ It imports `src/shared/`, `src/preload/domains/*` and `src/renderer/` directly, and mounts Kleron's own chat components against the shimmed `window.api`. Nothing moves to `src/shared/` for the client's sake.
- **Build target.** The renderer's Vite config pins `chrome156` to Electron 45. Android System WebView was tracking Chromium ~152–153 in mid-2026, so the client needs **its own, lower target** — it does not inherit the renderer's. Confirm the floor against the WebView version on the actual test phone before setting it.
- **Mobile shell — the one genuinely new surface.** A single-column view, *not* `Hub.vue`: the Dockview grid, `stores/layout` and the panel system stay out (§3.3). It mounts the conversation list, the chat transcript and composer, and `HubNeedsYou` / `HubSquadAsk` for Familiar asks.
- **Chats and Familiars are close to one surface, not two.** Familiar threads are conversations in the same `ChatDatabase`, so the transcript and composer cover both; the only Familiar-specific addition is the asks list.
- Screens: Chats (list with running and waiting badges), Chat (transcript, live turn, composer, permission sheet, stop), Needs you (asks), New chat (agent, model and effort picker), and later Board and Wiki.
- **Capacitor shell:** FCM, back button, keyboard insets, share target, secure storage for the D11 bearer token, biometrics, haptics, status bar. Two known costs, both reported against Capacitor 8 rather than hit by us: it needs Node 22+ and a current Android Studio, and targetSdk 36 enforces edge-to-edge so the WebView draws under the system bars. For a chat composer the keyboard inset is the thing most likely to feel broken — community reports point at `@capacitor/keyboard` 8.0.4+ and letting the SystemBars plugin own insets. **Budget a day for the keyboard alone** rather than assuming it works.
- A service worker is only needed for the development/browser build. It caches the app shell, never chat content.

### 3.6 Push notifications

*Rewritten 2026-12-16 — mostly already built.*

- **ntfy is the v1 path and already ships.** WS37-25 built `familiar.notify.needsYou/brief/done/stuck` on `src/main/services/notifications/ntfy.ts`, routed through `notify()` as the `familiar` type, honouring `notifications.ntfy.familiar` and the ntfy `when`. ntfy has an Android app. For the Familiar half, pointing this at the phone is configuration, not code.
- ~~Web Push with VAPID~~ and the `web-push` dependency are **dropped**. The old R2-3 is retired.
- **Still to do:** chat events (permission needed, turn finished for subscribed chats) are not in the WS37-25 event set and need adding there, not in a parallel mechanism.
- **FCM through Capacitor** is the step up from ntfy: notifications branded as Kleron rather than as ntfy, and tappable straight into a chat. Worth it only after the app exists; ntfy covers the prototype.
- **Content stays off the push service** either way. Payloads carry only a chat or card id and a generic title. WS37-25 already holds this line (N7: a push names the Familiar and the space, never the job or ask).
- ~~iOS supports push only for PWAs installed to the home screen (iOS 16.4+).~~ Out of v1 scope (D1).

### 3.7 Why one repo (`src/remote/`, not its own)

*Added 2026-12-16, recording the rationale behind D12 so it isn't relitigated.*

**The repo is already shaped for it.** `tsconfig.web.json` compiles `src/renderer/src/**/*`, `src/shared/**/*` **and** `src/preload/**/*.ts` as one project, with the `@renderer` and `@shared` paths resolved — exactly the three trees the shim imports. Adding `src/remote/**/*` to that `include` gives the client full typechecking against the renderer components and the preload domain modules with no new plumbing. `packages/*` (an npm workspace holding two private packages, each typechecked by `typecheck:packages`) is the existing precedent for a sub-project.

**A separate repo forces one of two bad options.** The shim's whole value is importing the renderer *directly*.

1. **Publish the renderer as a library.** It isn't one: no entry points, no exports map, imports resolved through the `@renderer` alias. This means defining and then maintaining a public API over 58 chat components plus their stores and composables, which permanently constrains refactoring them. What makes the shim cheap is precisely that nothing has to be declared public.
2. **Duplicate, or use a submodule.** Against golden rule 1, and it admits version skew: rename a channel in `contract.ts` and a client built from an older checkout breaks at runtime instead of at `npm run typecheck`.

**D15's allowlist test settles it.** The test reads the lists against `IpcInvokeMap`, `IpcSendMap` and `IpcEventMap` as the contract actually declares them, so a channel that was renamed or removed fails the build instead of silently becoming an entry that matches nothing (*amended 2026-12-16, S5: it does not fail on a channel **added** to the contract — default deny already makes that one unreachable, which is the safe outcome; §10 lists what it does fail on*). That test can only exist in the same typecheck as the contract. Since the allowlist is the security boundary (§4), the boundary has to live next to the thing it bounds.

**The Android toolchain is the one real argument the other way**, and two things defuse it:

- `electron-builder.yml` already excludes `src/*` from `files`, so `src/remote/` adds nothing to the desktop installer.
- eslint ignores whatever git ignores (`includeIgnoreFile(.gitignore)`), so generated native output stays out of lint for free.

**Commit `android/`.** Capacitor generates it, but the customisations live inside it — icons, splash, `AndroidManifest` permissions, plugin registration, and the keyboard and edge-to-edge config §3.5 budgets a day for. Gitignoring it loses those on every regeneration.

**Never commit the signing key.** The keystore and its passwords are gitignored (`*.keystore`, `*.jks`, `keystore.properties`) and referenced from Gradle, alongside the existing `.env.local` patterns. Settle this before the first release build, not after.

**Known cost:** sharing `tsconfig.web.json` means a type error in `src/remote/` fails `npm run typecheck` for desktop work too. That is the right default while the client is young, because it is what catches contract skew. If it turns noisy, the escape hatch is a `tsconfig.remote.json` that references the web project.

## 4. Security model

- **What's at stake:** a `control` device can start agent turns, which can mean running code on the desktop. The controls:
  - Off by default and Advanced only (D12).
  - Reachable only on the tailnet (D1, D2).
  - Per-device bearer tokens that can be revoked and given a scope (D11).
  - A fixed list of allowed actions (D10), enforced as a **channel allowlist** (D15).
  - No way to raise a permission mode (§3.3).
- **The shim widens the blast radius, so the allowlist carries the weight** *(added 2026-12-16)*. In the draft, the narrowness of five intent kinds was itself the boundary. A generic `/rpc` has no such narrowness: without D15 a paired phone could reach `fs:*`, `terminal:*`, `git:*` and settings. The allowlist is therefore not a convenience but the boundary, it defaults to deny, and it is built in R0-2 **before** pairing exists so there is never a window in which a paired device has the full contract.
- **Bearer, not cookie** *(added 2026-12-16)*. D11's change also removes the CSRF surface: a bearer token in a header is not sent ambiently by the platform, so there is no cross-site request to forge and §3.2's `Origin` check is dropped rather than weakened.
- **Visibility:** while any device is connected, a header chip shows "Remote: N connected" and opens the device list. Remote-originated messages and card moves are labelled with the device.
- **Audit log:** append-only `userData/remote/audit.jsonl` with time, device, action and target. Message text isn't logged.
- **Kill switch:** "Remote: Disconnect all devices" stops the gateway and ends every stream. Re-enabling doesn't revoke tokens; Revoke does.

## 5. Settings, commands and UI surface

Keys go in `src/shared/settings/types.ts`, `defaults.ts` and `metadata.ts`, and are wired into a new `src/renderer/src/components/settings/SettingsRemote.vue` tab.

| Key | Type | Default | Tier |
|---|---|---|---|
| `remote.enabled` | boolean | `false` | `{ min: 'advanced' }`, because it exposes agent control over the network |
| `remote.port` | number | `47821` | `'ungated'`, sub-setting of `remote.enabled` |
| `remote.httpsPort` | number | `8443` | `'ungated'`, sub-setting of `remote.enabled` |
| `remote.manageTailscaleServe` | boolean | `true` | `'ungated'`, sub-setting of `remote.enabled` |
| `remote.pinTailnetUser` | boolean | `true` | `'ungated'`, sub-setting of `remote.enabled` |
| ~~`remote.push.enabled`~~ | ~~boolean~~ | ~~`false`~~ | **Dropped 2026-12-16.** Push for Familiars is already `familiar.notify.*` (WS37-25, §3.6); a second switch would split one concept across two settings trees. R1-3's chat events join that same set. An FCM switch, if R2-2 happens, belongs beside them too, not here. |
| `remote.browserTarget` | — | — | *Considered and rejected 2026-12-16.* The client's build target (§3.5) is a build-time constant in its Vite config, not a user setting. |

Add the `remote.enabled` call to the Tier decisions table in [[spec-experience-modes]].

- **Command palette:** "Remote: Pair device", "Remote: Show connected devices", "Remote: Disconnect all devices", "Remote: Toggle gateway".
- **Shortcuts:** none by default. Pairing is rare, and a single key that exposes agent control is a hazard.
- **Errors:** gateway, Tailscale and pairing failures go through `notifyError`, with actions where they help: "Open settings", "Copy `tailscale up`", "Retry".
- **MCP:** no new tools.

## 6. Card breakdown (proposed)

| Card | Title | Depends | Summary |
|---|---|---|---|
| R0-1 | Tailscale serve spike | — | Verify the `tailscale serve` flags, the status JSON shape, Funnel detection and the `Tailscale-User-Login` header against a real tailnet. Write the findings into this spec before R0-2 starts. *2026-12-16: partly answered from the docs — see §3.1. The flags and the header are settled; the status JSON shape and Funnel detection are still open, so the card stands, smaller.* |
| R0-2 | Gateway skeleton **and channel allowlist** | 1 | `src/main/remote/`, the loopback server, lifecycle on `remote.enabled`, serve management, settings keys and tab, the experience-mode tier. *Amended 2026-12-16:* plus D15's allowlist over `IpcInvokeMap`/`IpcSendMap`/`IpcEventMap` with `read` and `control` subsets, default deny. This lands **before** R0-3. |
| R0-3 | Pairing and device registry | 2 | QR modal, pairing endpoint, ~~cookie tokens~~ **bearer tokens in the Android keystore (D11)**, `devices.json`, Revoke, ~~Origin and~~ rate-limit checks, audit log. |
| R0-4 | `/rpc`, `/events` and the SSE tap | 3 | *Amended 2026-12-16:* `POST /rpc` and `GET /events` behind the allowlist, the `onBroadcast` tap (D8) forwarding `parser:event` and `kanban:changed`, plus the `/api/*` reads the pairing page needs. |
| R0-5 | The shim | 4 | *New 2026-12-16.* `IpcRendererLike` over HTTP/SSE; re-run the preload domain assembly; the four `sendSync` channels per §3.3; stub `window.kleron`. Verified in **desktop Chrome**, not on a phone. |
| R0-6 | Mobile shell (chats + Familiars) | 5 | *New 2026-12-16, replaces the old R0-5, R1-1 and R1-2.* `src/remote/` Vite build with its own browser target; single-column shell mounting the conversation list, transcript, composer, permission sheet and `HubNeedsYou`/`HubSquadAsk`. Includes the `stores/layout` guards §3.3 warns about — **the main unknown in the estimate**. |
| R0-7 | Capacitor wrap | 6 | *New 2026-12-16 (D16).* Android project, keyboard insets and edge-to-edge, back button, secure storage for the bearer token, app icon and splash. Last, deliberately. |
| R1-1 | Connected-device chip | 3 | *Renumbered from R1-3.* Header chip, device list, "Disconnect all". |
| R1-2 | New chat and agent picker | 6 | *Renumbered from R2-1.* Agent, model and effort picker with permission-mode and WS24 bounds — now ordinary store calls, not intents. |
| R1-3 | Chat events for ntfy | 6 | *New 2026-12-16.* Add "permission needed" and "turn finished" to WS37-25's event set (§3.6), content-free per N7. |
| R2-1 | Board writes | R0-4 | *Renumbered from R2-2.* Create, move and edit cards through `KanbanService`. |
| R2-2 | FCM through Capacitor | R0-7 | *Replaces the old R2-3.* Kleron-branded notifications that tap into a chat. ~~VAPID and `web-push`~~ are dropped — ntfy already covers v1 (§3.6). |
| R2-3 | Relabel Claude Remote Control | — | *Renumbered from R2-4.* D14. |
| — | ~~Renderer intent bridge~~, ~~Simplified live turn view~~ | — | **Dropped 2026-12-16** (D6, D9). The renderer runs on the phone. |

**Phases:**

*Amended 2026-12-16.* The shim moved chat control out of R1 and into R0, because once the renderer runs on the phone a read-only build costs the same as a read-write one — the allowlist is the only difference. R0 is therefore no longer read-only, which weakens the original gate. Two ways to keep it honest, in preference order: run the **Discord connector** (§1) for a week first, which already answers "would I reply from my phone?" for the Familiar half at zero cost; or ship R0 with a `read`-scoped device only and widen the scope after the week.

- **R0, a validation spike:** the gateway, the shim and the mobile shell, through to a Capacitor build. ~~read only~~ — see the note above. Decision criterion unchanged: did you open it on purpose more than a few times, and was "I wish I could reply" the main frustration? If not, stop here.
- **R1:** the device chip, new chats, and chat events on ntfy.
- **R2:** board writes, FCM, and the D14 relabel.

## 7. Risks

- ~~**Renderer-dependent chat control.**~~ **Withdrawn 2026-12-16** (D6): nothing is relayed through the desktop renderer, so the desktop window may be closed.
- **Evicted conversations.** WS20-10's LRU eviction means a remote send can target a conversation whose state isn't loaded. R0-6 must hydrate it first and has a test for this.
- **Desktop stores on a phone** *(added 2026-12-16)*. The flip side of the shim: the renderer's stores assume a desktop, and `stores/layout` in particular is read by `ChatToolCard`. The mitigation is a present-but-inert layout store plus small guards (§3.3), but the **number** of such guards is unknown until R0-6 is attempted, and it is the main thing that could make R0-6 overrun. If it sprawls past a handful, the fallback is to fork the few offending components into `src/remote/` rather than guard them in place.
- **WebView lags Electron** *(added 2026-12-16)*. Chromium ~152–153 in the WebView against Electron 45's 156. Anything the renderer relies on from the newest few Chromium versions has to degrade. Setting the client's own build target (§3.5) catches the syntax, not the runtime APIs.
- **Capacitor keyboard and edge-to-edge** *(added 2026-12-16)*. targetSdk 36 draws the WebView under the system bars; for a chat composer that is the most likely thing to feel broken. Budgeted at a day (§3.5).
- ~~**iOS stops SSE in the background.**~~ Out of v1 scope (D1). The gateway still keeps a short replay buffer per device so an Android client reconnects with `Last-Event-ID` after a doze.
- **Existing `tailscale serve` config.** Never overwrite other entries; only remove what Kleron added (§3.1).
- ~~**Thin live view.**~~ **Withdrawn 2026-12-16** (D9): the real aggregator and the real components run on the phone.
- **Brand differences.** Permission prompts and interrupts differ by brand. The bridge reuses whatever the desktop already does per brand, so the phone has the same gaps as the desktop.
- **Multiple desktops.** Each desktop is its own origin and, with D16, its own paired app install, which is clumsy past two machines. A hub is in the backlog.

## 8. Out of scope / backlog

- A relay transport for use without Tailscale. It would have to be self-hostable, end-to-end encrypted and optional, behind the same API.
- Plain LAN mode with self-signed TLS.
- A multi-desktop hub client.
- Switching projects from the phone.
- Terminals, file editing and git from the phone.
- Voice input through the phone's own speech-to-text (it may come free with the OS keyboard).
- ~~Moving the stream aggregator to `src/shared/` (see D9).~~ Withdrawn 2026-12-16 — unnecessary.
- iOS, which D1 defers out of v1. The shim and the client are unaffected; a Capacitor iOS target is mostly the push and background-SSE story again.
- An FCM path that replaces ntfy rather than sitting beside it.

## 9. Existing remote features (audit 2026-09-30, no action in this spec)

Recorded for a later decision. Checked against Claude Code 2.1.283, from the code and `--help` only; nothing was run live.

- **Claude Remote Control.** Spec panel › Confirm mode › Remote toggle runs `claude --remote-control '<name>' …` in a PTY (`src/renderer/src/composables/useKickoff.ts:294-323`). The flag is still valid. Problems:
  - Unavailable for chat sessions, non-Claude agents and Auto mode.
  - The URL regex runs on raw, unbuffered PTY chunks for every terminal (`src/main/terminal/TerminalManager.ts:393`).
  - The modal reopens on every match (`App.vue:387`).
  - The toggle isn't reset after a kickoff.
  - No version check, no tier and no tests.
- **`claude-cloud` executor** (Ouro's, now used by artifact Refine). Despite the name it runs a local `claude --bg` session (`src/main/services/executors/ClaudeCloudExecutor.ts`). It was live-tested once, on 2.1.217. Two problems:
  - It falls back to the most recent worktree when no id matches, so it can merge the wrong session's work (`:284`).
  - A `blocked` session is mapped to `running` forever.
- **`claude-web` contract (`--cloud` / `--teleport`).** Data only, with no executor (`src/shared/loop/remote.ts:107`).
- **Codex cloud executor.** Never live-tested (`liveSmokeProven: false`). Its parsers are written against guessed output.

## 10. Verification

**Unit tests (vitest), with the gateway kept free of electron imports per the vitest constraint:**

- **Pairing:** a code works once, expires, and is rate-limited after wrong attempts. A revoked bearer token gets a 401 and its SSE stream closes. A `read` scope gets a 403 on control channels. ~~An `Origin` mismatch is rejected.~~ *(dropped with the cookie, D11.)*
- **Channel allowlist (D15)** *(added 2026-12-16; amended the same day, S5)*: parse `IpcInvokeMap`, `IpcSendMap` and `IpcEventMap` out of `src/shared/ipc/contract.ts` and check the lists against them. It does **not** fail on a newly added channel — default deny already makes one unreachable, which is the safe outcome. It fails on: a listed channel the contract no longer has, a listed channel matching a denied prefix, a channel in both the `read` and `control` lists, and any named write channel (settings writes, chat and card deletes, `squad:take-over`, `claudeStream:setPermissionMode`) turning up in either list. It parses the one file rather than building a program, because the full-program walk in `src/preload/__tests__/contract.test.ts` takes about a minute.
- **Gateway dispatch** *(added 2026-12-16, S4)*: the gateway reaches a channel **through its registered IPC handler**, never around it. The test pins `callInvokeHandler`/`callMessageHandler` on the dispatch path, bans importing `SettingsService`, `ChatDatabase`, `AgentSessionService`, `KanbanService` and `WikiService` from anything under `src/main/remote/` that serves a request, and checks the guards run before dispatch and that the dispatched arguments are the guarded ones. `settings:getAll` is why: it blanks secrets *inside its handler* (`src/main/ipc/settingsHandlers.ts:17`), so a gateway reading `settingsService.getAll()` would hand a paired phone every API token on the machine.
- **Argument guards and the permission overlay** *(added 2026-12-16, B1-B3)*: each control channel's guard rebuilds its arguments field by field, drops `toolGate`, `permissionHandler`, `fafo` and `projectRoot` from `claudeStream:start`, replaces a permission response's `updatedInput` with the input the gateway recorded, and refuses a path outside the open project (including the `project-evil` sibling a prefix check would pass). `settings:getAll` and `settings:changed` both leave with `chat.permissionMode` forced to `default`, `chat.allowAutoPermission` off and `agents.mcp.alwaysAllow` empty, so the renderer on the phone never self-approves. One test names the residue: a brand whose `permissionModes` excludes `'default'` keeps Auto, because `resolvePermissionMode` has nothing to downgrade to.
- **Shim** *(added 2026-12-16)*: `invoke` rejects on a denied channel; `on`/`removeListener` subscribe and unsubscribe against one `/events` stream without leaking listeners; the two init `sendSync` values are present before `window.api` is assembled; `store:setSync` is answered locally with `{ ok: false }` and never leaves the device (S1).
- **Serve management:** fixtures of `tailscale serve status --json` captured in R0-1 cover a free port, a taken port and Funnel on.
- **Event tap:** ~~`parser:event` is forwarded only to devices subscribed to that conversation; `permission` goes to every device.~~ *Amended 2026-12-16, S3:* there are no per-conversation subscriptions. A device's scope already covers the whole open project, so filtering by conversation would save bandwidth, not widen or narrow what the device may see; `streamIngest` on the phone drops frames for conversations it has not hydrated. The test asserts instead that every forwarded channel is on the allowlist, that a denied channel never reaches a device, and that `settings:changed` arrives with the policy overlay applied. Per-conversation subscriptions are a bandwidth optimisation for after R0.

**In the running app:**

- Pair a phone on the tailnet, then:
  - read a chat and the board;
  - send a message, which shows on the desktop as "via <device>" and persists;
  - answer a permission prompt from the phone, and the desktop card resolves;
  - interrupt a running turn;
  - *(added 2026-12-16)* open a Familiar thread and answer an ask from Needs you;
  - *(added 2026-12-16)* watch a running turn render tool cards and a diff card as they stream, matching the desktop;
  - *(added 2026-12-16)* do all of the above with the desktop **window closed** (D6).
- *(added 2026-12-16)* With the composer focused and the keyboard open, the transcript is not covered and the composer sits above the keyboard, on a targetSdk 36 build (§3.5).
- Turning `remote.enabled` off stops the gateway and removes Kleron's serve entry. `tailscale serve status` no longer lists it.
- With Funnel turned on for the port, the gateway refuses to start and says why.
- In Lite and Nimble the Remote settings tab is hidden.

## Related

[[spec-kanban-sync]] (desktop-to-desktop board sync, a separate problem) · [[executors-remote-cli]] (Claude and Codex remote CLI findings) · [[spec-experience-modes]] (tier governance) · [[spec-chat-performance]] (WS20 eviction and hydration) · [[spec-familiar-squad]] (§8 Off-desk: the ntfy pings and the Discord connector this spec leans on) · [[spec-codebase-hardening]] (WS47-1, the IPC contract the shim is built on)
