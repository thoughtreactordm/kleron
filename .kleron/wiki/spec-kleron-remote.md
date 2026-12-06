---
title: 'Spec: Kleron Remote (phone access to chats and the board)'
created: '2026-10-01T02:16:55.751Z'
updated: '2026-10-01T02:16:55.751Z'
---
# Spec: Kleron Remote (phone access to chats and the board)

**2026-12-06:** superseded in part by [[spec-kleron-pocket]], which drops the transcript surface for a distilled Decide / Watch / Capture one built on the Hub, Spaces and Familiars, and is a **native Android app rather than a PWA** (owner's call). Superseded: §3.5's screens, §3.6's Web Push, D6, D9, D10, **D4** (the gateway no longer serves the app) and the **cookie and Origin/CSRF half of D11** (a bearer token in the Android Keystore replaces it). Carried forward and still the reference: D1–D3, D5, D7, D8, D11's device registry, D12–D14, §4 and §5. D1's Tailscale choice stands, but no longer because a LAN origin is not a secure context — that constraint was the browser's. §9's audit of the existing remote features also stands.

Workstream: proposed, not created (WS25 and WS26 are taken, so card IDs below use `R<phase>-<n>` placeholders). Status: draft 2026-09-30, cards not cut. Covers a phone PWA that pairs with a desktop running Kleron to read and drive chats, pick agents and models, answer permission prompts, and work the kanban board.

## 1. Premise

From a phone, you should be able to check on and drive the agents running on your desktop: see that a turn has finished or is waiting on a permission prompt, answer it, send the next message, and move a card. Today the only path is Claude Code's own Remote Control (§9), which covers a single Claude PTY session and can't see Kleron's chats, other brands or the board.

Alternatives considered:

| Option | Why not |
|---|---|
| Claude Remote Control (`claude --remote-control`) | Claude only, one terminal session, no Kleron chat history, board or permission cards. It stays a separate, complementary feature. |
| SSH plus tmux, or VNC, from the phone | No usable mobile UI. |
| Hosted relay that Kleron runs | Puts a cloud service in the core shell, against golden rule 3. It stays a possible later transport (§8). |
| **Desktop-served PWA over Tailscale** | **Chosen.** No third-party server, uses the identity and TLS the user's tailnet already provides, and is off unless turned on. |

## 2. Locked decisions (proposed)

| # | Decision | Choice |
|---|---|---|
| D1 | Transport | **Tailscale only for v1.** The gateway listens on `127.0.0.1` and `tailscale serve` exposes it to the tailnet over HTTPS (`<host>.<tailnet>.ts.net`). The gateway never binds a LAN or public interface. Plain-LAN mode is out: an `http://192.168…` origin isn't a secure context, so the PWA couldn't install a service worker or receive push. |
| D2 | Never public | **Refuse to run behind Tailscale Funnel.** If `tailscale serve status` shows Funnel on the gateway port, stop the gateway and say why. |
| D3 | Wire protocol | **JSON over HTTPS for requests, Server-Sent Events for the event stream.** SSE needs no new dependency (there is no `ws` in `package.json`), passes through `tailscale serve` unchanged, and reconnects with `Last-Event-ID`. |
| D4 | Hosting | **The gateway serves the PWA itself**, so the app and the API share one origin. There's one installed PWA per desktop; a multi-desktop hub is in the backlog. |
| D5 | Reads | **Reads come straight from main-side services:** `ChatDatabase` (the same reads as `chat:listConversationSummaries` and `chat:getMessages`, `src/main/ipc/chatDbHandlers.ts:48-87`), `KanbanService`, `WikiService`. None of them needs the renderer. |
| D6 | Chat mutations | **Chat mutations are relayed to the renderer as intents** and run through the same store actions the desktop UI uses (§3.3). Main could start and send a turn by itself (`ClaudeStreamSession` builds the full invocation), but the renderer turns `parser:event` into `ChatMessage` rows and persists them (`src/renderer/src/utils/stdoutParser.ts`, `chatStore.persistMessage`, `src/renderer/src/stores/chat.ts:2540`). A send that skips the renderer would leave no user message and no transcript. Relaying keeps one state machine, and every brand works, including the legacy PTY brands whose prompts `useKickoff` builds in the renderer. |
| D7 | Board mutations | **Board mutations call `KanbanService` directly in main**, as the `kleron_kanban_*` MCP tools do (`src/main/kleron-tools/kanban.ts`). The renderer catches up through `KanbanWatcher`'s `kanban:changed`. |
| D8 | Live events | **The gateway taps broadcasts in main with `onBroadcast`** (`src/main/services/windowBroadcast.ts:11`), the same tap `TurnJournal` and `LocalAgentExecutor` use, and forwards `parser:event` and `kanban:changed` to subscribed devices. No new emitters. |
| D9 | Live rendering | **The phone draws a simplified live view of a running turn** from raw `StreamEvent`s (text, tool-call headers, permission requests). On `turn:end` it refetches the persisted messages. Porting the renderer's aggregator to `src/shared/` is deferred until the simple view proves too thin. |
| D10 | Scope of control | **Remote can:** read chats, send to a chat, start a chat with an agent, model and effort, interrupt, answer permission prompts, read the wiki, and create, move and edit cards. **Remote can't:** use terminals, edit files, run git, change settings, raise a chat's permission mode, or switch the open project. |
| D11 | Pairing and auth | **Pair by QR code, then use one token per device** (§3.2). Each device has a scope, `read` or `control`, and can be revoked on its own. |
| D12 | Isolation | **Self-contained module `src/main/remote/`**, started only when `remote.enabled` is on. Nothing in core imports it. It's off by default and requires Advanced (`tier: { min: 'advanced' }`). |
| D13 | Project | **The gateway serves the PM root that is currently open** (main's `projectState`). The phone shows the project name and follows desktop project switches; it can't switch projects itself. |
| D14 | Naming | **The existing feature is relabelled "Claude Remote Control"** in its UI so it isn't confused with Kleron Remote. |

## 3. Design

### 3.1 Gateway (`src/main/remote/RemoteGateway.ts`)

- A Node `http` server on `127.0.0.1:<remote.port>`, the same pattern as `KleronMcpService` (`src/main/services/KleronMcpService.ts:305-327`) but a separate server with its own auth. The port is fixed (default `47821`, configurable) so the `tailscale serve` mapping stays stable.
- **Tailscale setup:** on enable, find the `tailscale` CLI with the WS22 executable resolver and read `tailscale serve status --json`. If the HTTPS port is free, add `tailscale serve --bg --https=<remote.httpsPort> http://127.0.0.1:<remote.port>`. Never overwrite an existing serve entry: if the port is taken, report it and let the user choose another. Disable removes only the entry Kleron added. If Tailscale is missing or logged out, the gateway stays off and the settings tab says what to do. The exact CLI flags and JSON shape must be verified in R0-1 before code depends on them.
- **Tailscale identity:** `tailscale serve` adds `Tailscale-User-Login` to proxied requests. Optionally (`remote.pinTailnetUser`) the gateway rejects requests whose login differs from the one recorded at pairing. This is defence in depth, not the main auth.
- **Static files:** serves the built PWA from `out/remote/`.
- **Lifecycle:** starts and stops with `remote.enabled`. It also stops on Funnel detection (D2), on "Remote: Disconnect all devices", and on app quit.

### 3.2 Pairing and devices

1. Desktop: "Remote: Pair device" opens a modal with a QR code, reusing the `qrcode` rendering in `RemoteControlModal.vue`. The QR encodes `https://<host>.ts.net:<port>/pair#<code>`. The code is 128 random bits, single use, valid for 2 minutes, and sits in the URL fragment so it never reaches a log. The modal also offers the scope (`read` or `control`), defaulting to `control`.
2. Phone: the pairing page POSTs the code and a device name. The gateway issues a 256-bit device token as an `HttpOnly; Secure; SameSite=Strict` cookie and stores only its SHA-256 hash, along with name, scope, creation time, last seen and the tailnet login, in `userData/remote/devices.json`. Hashes aren't secrets, so this file doesn't need `SecretsService`.
3. Each request is checked for the cookie hash, the device's scope, and an `Origin` that matches the gateway origin (CSRF guard). A wrong pairing code rate-limits further pairing attempts.
4. Settings › Remote lists devices with last-seen times, and each one has a Revoke button. Revoking ends that device's SSE stream immediately.

### 3.3 Chat relay (main ↔ renderer)

- The gateway sends `remote:intent` `{ intentId, deviceId, kind, payload }` to the main window. Kinds: `send`, `newChat`, `interrupt`, `permission`, `listAgents`.
- A renderer composable, `useRemoteBridge`, set up once in `App.vue` next to `useThemeSync`, runs each intent through the existing actions: the composer's send path for a given conversation id, `kickoff` for a new chat, `claudeStreamInterrupt`, and the permission-card answer path. It replies on `remote:intent-result` with ok/error and any new conversation id.
- **Use the per-conversation accessors.** The bridge has to address chats by id with the `*For(convId)` accessors, never the focused projections (`chatStore.messages`, `isStreaming`), which follow whichever panel has focus. A send to a conversation that isn't loaded, or was evicted by WS20-10's LRU, has to hydrate it first.
- A remote send is marked as from a device (`origin: { deviceId, name }` on the user message part) so the desktop chat shows "via <device>".
- **New chats** use the project's default permission mode and the active experience mode's bounds (WS24). The phone can't choose Auto or bypass modes.
- **Agent catalog:** `listAgents` returns the renderer's `useAgentConfig` list with availability, brands, models and effort levels. Effort levels follow the brand filtering already in place (`max` and `ultracode` are Claude only).
- **Renderer not running:** on macOS the app can outlive its window. Chat intents then fail with "Kleron's window is closed", and reads and board actions keep working.

### 3.4 API sketch

| Method | Path | Scope | Backing |
|---|---|---|---|
| GET | `/api/session` | read | device, scope, desktop name, open project, gateway version |
| GET | `/api/chats` | read | `listConversationSummaries` |
| GET | `/api/chats/:id/messages?before&limit` | read | `getMessages` |
| POST | `/api/chats` | control | intent `newChat` |
| POST | `/api/chats/:id/send` | control | intent `send` |
| POST | `/api/chats/:id/interrupt` | control | intent `interrupt` |
| POST | `/api/chats/:id/permission` | control | intent `permission` |
| GET | `/api/agents` | read | intent `listAgents` (cached briefly) |
| GET | `/api/board`, `/api/cards/:id` | read | `KanbanService` |
| POST/PATCH | `/api/cards`, `/api/cards/:id`, `/api/cards/:id/move` | control | `KanbanService` |
| GET | `/api/wiki?q=`, `/api/wiki/:name` | read | `WikiService` (read only) |
| GET | `/api/events` | read | SSE: `stream` (subscribed chats only), `permission` (all chats), `turn-end`, `board-changed`, `desktop` (project switched, window closed) |

The request and response types live in `src/shared/remote/types.ts` so the gateway and the PWA share them.

### 3.5 PWA (`src/remote/`)

- Vue 3, `@nuxt/ui` and Tailwind, built by its own Vite config into `out/remote/`. It imports only `src/shared/`; renderer components depend on `window.api`, so they can't be reused directly. Pure helpers (markdown rendering, part types) move to `src/shared/` only when the PWA actually needs them.
- Screens: Chats (list with running and waiting badges), Chat (transcript, live turn, composer, permission sheet, stop), New chat (agent, model and effort picker), Board (columns as tabs, card sheet with move and edit), Wiki (search and read).
- Manifest and service worker for installation. The service worker caches only the app shell, never chat content.

### 3.6 Push notifications (R2)

- Web Push with VAPID. The desktop sends the push itself, so no Kleron server is involved. The private key lives in `SecretsService` (Electron `safeStorage`). This needs the `web-push` dependency or an equivalent.
- Events: permission needed, turn finished (only for chats the device is subscribed to), card moved to In Review.
- **Content stays off the push service.** Payloads carry only a chat or card id and a generic title, because they pass through the browser vendor's push service. The PWA fetches the details over the tailnet when opened.
- iOS supports push only for PWAs installed to the home screen (iOS 16.4+). The pairing page says so.

## 4. Security model

- **What's at stake:** a `control` device can start agent turns, which can mean running code on the desktop. The controls:
  - Off by default and Advanced only (D12).
  - Reachable only on the tailnet (D1, D2).
  - Per-device tokens that can be revoked and given a scope (D11).
  - A fixed list of allowed actions (D10).
  - No way to raise a permission mode (§3.3).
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
| `remote.push.enabled` | boolean | `false` | `'ungated'`, sub-setting of `remote.enabled` (R2) |

Add the `remote.enabled` call to the Tier decisions table in [[spec-experience-modes]].

- **Command palette:** "Remote: Pair device", "Remote: Show connected devices", "Remote: Disconnect all devices", "Remote: Toggle gateway".
- **Shortcuts:** none by default. Pairing is rare, and a single key that exposes agent control is a hazard.
- **Errors:** gateway, Tailscale and pairing failures go through `notifyError`, with actions where they help: "Open settings", "Copy `tailscale up`", "Retry".
- **MCP:** no new tools.

## 6. Card breakdown (proposed)

| Card | Title | Depends | Summary |
|---|---|---|---|
| R0-1 | Tailscale serve spike | — | Verify the `tailscale serve` flags, the status JSON shape, Funnel detection and the `Tailscale-User-Login` header against a real tailnet. Write the findings into this spec before R0-2 starts. |
| R0-2 | Gateway skeleton | 1 | `src/main/remote/`, the loopback server, lifecycle on `remote.enabled`, serve management, settings keys and tab, the experience-mode tier. |
| R0-3 | Pairing and device registry | 2 | QR modal, pairing endpoint, cookie tokens, `devices.json`, Revoke, Origin and rate-limit checks, audit log. |
| R0-4 | Read API and SSE | 3 | `/api/session`, chats, messages, board, wiki; SSE with the `onBroadcast` tap for `parser:event` and `kanban:changed`. |
| R0-5 | PWA shell (read only) | 4 | `src/remote/` Vite build, Chats, Chat transcript, Board and Wiki screens, install manifest. |
| R1-1 | Renderer intent bridge | 4 | `remote:intent` and `useRemoteBridge`; `send`, `interrupt` and `permission` on conversations addressed by id (hydrate if evicted); device-origin label. |
| R1-2 | Live turn view and composer | 1, 5 | Simplified live rendering from `StreamEvent`s, refetch on `turn:end`, permission sheet, stop button. |
| R1-3 | Connected-device chip | 3 | Header chip, device list, "Disconnect all". |
| R2-1 | New chat and agent picker | R1-1 | `listAgents` and `newChat` intents with permission-mode and WS24 bounds. |
| R2-2 | Board writes | R0-4 | Create, move and edit cards through `KanbanService`. |
| R2-3 | Web Push | R0-3 | VAPID key in `SecretsService`, subscription per device, the three notification events, content-free payloads. |
| R2-4 | Relabel Claude Remote Control | — | D14. |

**Phases:**

- **R0, a validation spike:** read only. Use it for a week before building R1. Decision criterion: did you open it on purpose more than a few times, and was "I wish I could reply" the main frustration? If not, stop here.
- **R1:** control of existing chats.
- **R2:** new chats, board writes and push notifications.

## 7. Risks

- **Renderer-dependent chat control.** Chat intents need the main window. That's acceptable on Linux and Windows, where closing the window quits; on macOS it shows as a clear "window closed" state (§3.3).
- **Evicted conversations.** WS20-10's LRU eviction means a remote send can target a conversation whose state isn't loaded. R1-1 must hydrate it first and has a test for this.
- **iOS stops SSE in the background.** The PWA reconnects with `Last-Event-ID` when it comes back to the foreground, and push (R2-3) covers the background. The gateway keeps a short replay buffer per device for this.
- **Existing `tailscale serve` config.** Never overwrite other entries; only remove what Kleron added (§3.1).
- **Thin live view.** D9's simple renderer may feel worse than the desktop. The fallback is to move the aggregator to `src/shared/`, sized after R1-2.
- **Brand differences.** Permission prompts and interrupts differ by brand. The bridge reuses whatever the desktop already does per brand, so the phone has the same gaps as the desktop.
- **Multiple desktops.** Each desktop is its own origin and its own installed PWA, which is clumsy past two machines. A hub is in the backlog.

## 8. Out of scope / backlog

- A relay transport for use without Tailscale. It would have to be self-hostable, end-to-end encrypted and optional, behind the same API.
- Plain LAN mode with self-signed TLS.
- A multi-desktop hub PWA.
- Switching projects from the phone.
- Terminals, file editing and git from the phone.
- Voice input through the phone's own speech-to-text (it may come free with the OS keyboard).
- Moving the stream aggregator to `src/shared/` (see D9).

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

- **Pairing:** a code works once, expires, and is rate-limited after wrong attempts. A revoked token gets a 401 and its SSE stream closes. A `read` scope gets a 403 on control routes. An `Origin` mismatch is rejected.
- **Serve management:** fixtures of `tailscale serve status --json` captured in R0-1 cover a free port, a taken port and Funnel on.
- **Event tap:** `parser:event` is forwarded only to devices subscribed to that conversation; `permission` goes to every device.

**In the running app:**

- Pair a phone on the tailnet, then:
  - read a chat and the board;
  - send a message, which shows on the desktop as "via <device>" and persists;
  - answer a permission prompt from the phone, and the desktop card resolves;
  - interrupt a running turn.
- Turning `remote.enabled` off stops the gateway and removes Kleron's serve entry. `tailscale serve status` no longer lists it.
- With Funnel turned on for the port, the gateway refuses to start and says why.
- In Lite and Nimble the Remote settings tab is hidden.

## Related

[[spec-kanban-sync]] (desktop-to-desktop board sync, a separate problem) · [[executors-remote-cli]] (Claude and Codex remote CLI findings) · [[spec-experience-modes]] (tier governance) · [[spec-chat-performance]] (WS20 eviction and hydration)
