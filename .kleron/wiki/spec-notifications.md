---
title: 'Spec: Notifications layer (OS, ntfy, toast placement)'
created: '2026-11-03T17:14:39.751Z'
updated: '2026-11-03T17:14:39.751Z'
---
# Spec: Notifications layer (OS, ntfy, toast placement)

Workstream: **WS34 Notifications**. Release: **0.27.1** (QoL patch). Status: draft 2026-11-03, cards cut.

One app-wide notifications layer. It sends OS notifications for every app event that needs you, not only Familiar's. It moves the ntfy push relay out of Familiar so any event can reach your phone. It gives users one Notifications settings tab. And it keeps in-app toasts visible when a Preview or Artifact view would cover them.

## 1. Premise

Native notifications "don't work" on any OS. An audit on 2026-11-03 found four causes.

1. **Almost nothing sends one.** The only OS notification path is `showOsNotification` in `src/main/familiar/notifier.ts`. Only Familiar notices and the uptime alert use it, and only while the main window is hidden or minimized. A finished chat turn, a waiting permission prompt, `kleron_ask_user`, an agent error and a wellbeing reminder never notify.
2. **"Hidden" is the wrong test.** Hyprland has no minimize, and a window on another workspace still reports `isVisible() === true`. Familiar therefore thinks you're looking and shows an in-app toast. The question to ask is whether a Kleron window is **focused**.
3. **macOS needs signing.** Since Electron 44, unsigned macOS builds (`identity: null`, `notarize: false`) emit `failed` instead of showing. Windows needs no signing: toasts need an app ID (AUMID) that matches a Start Menu shortcut, and the NSIS installer already creates one with `com.kleron.app`. Linux works through libnotify → `org.freedesktop.Notifications`, which depends on the notification daemon (mako, dunst, swaync, noctalia, KDE, GNOME), not on the compositor. A bare Electron test on Hyprland with noctalia reported `show`.
4. **Toasts hide under native views.** Preview and Artifact are `WebContentsView`s and draw above the DOM. `useOverlayObserver` swaps a view for a still screenshot while a menu or modal is open, but toasts never trigger it:
   - The toaster's viewport is moved to `<body>` once, at app mount, before any observer starts, so it is never tracked.
   - Toasts (`<ol role="region">` → `<li role="alert" data-state="open">`) match none of the overlay selectors.

Settings are scattered too:
- `wellbeing.toastPosition` is described as wellbeing-only, but `App.vue:216` applies it to every toast. It lives in the Wellbeing tab, which most users never open (wellbeing is off by default).
- The only OS-notification switch is `familiar.desktopNotifications`.
- ntfy settings live under Familiar.

## 2. Locked decisions

| # | Decision | Choice |
|---|---|---|
| N1 | Scope | One main-process notifications service owns OS notifications and the ntfy relay for every event type. In-app toasts stay on `useToast`/`notifyError`; this layer only fixes where toasts are placed. |
| N2 | Chat connectors | **Stay Familiar-only** (spec-familiar-connectors C1, C4). The Discord/Telegram hub is not part of this layer. Familiar keeps calling `deliverConnector` itself. |
| N3 | ntfy | **Moves out of Familiar** into the layer as a delivery channel. Familiar's notices reach ntfy through the service, like every other type. |
| N4 | Gate | OS notifications fire when **no Kleron window is focused** (`BrowserWindow.getFocusedWindow() === null`), not when the window is hidden. `notifications.os.when: 'always'` overrides this. |
| N5 | Types | A short, fixed list: `attention`, `turnComplete`, `turnError`, `familiar`, `wellbeing` (§3.2). Users switch each type on or off per channel. No per-brand or per-project granularity. |
| N6 | Errors are not switchable | `notifyError` toasts for a failed user action are outside this layer and always show (AGENTS.md: never fail silently). The type switches only cover background events. |
| N7 | ntfy privacy | Carried over from spec-familiar §9 and applied to every type: a push carries a type line, the agent brand and the project folder name, never chat titles, prompts, output, diffs or file names. Chat titles are generated from prompts and can name files. OS notifications are local and may include the chat title. |
| N8 | Toast placement | `notifications.toastPosition` is the preferred corner. When a visible native view covers it, the toaster moves to the first free corner (§3.5). Freezing a view only when a toast's rectangle overlaps it is the fallback. Toasts never freeze every view globally the way menus do. |
| N9 | Fallback | An OS notification that fails (`failed`, or `isSupported()` false) becomes an in-app toast, as Familiar does today. |
| N10 | Release | One integration branch `0-27-1/integration` off `main`. Card branches are `ws34/<slug>`, cut from and merged into it. The `0.27.1` bump is its own commit there. |

## 3. Design

### 3.1 Service (`src/main/services/notifications/`)

- **`os.ts`** — `showOsNotification` promoted from `familiar/notifier.ts`, plus:
  - pass the app icon (`resources/icon.png`), so notifications aren't generic on Linux
  - keep a `shown` set so click handlers survive garbage collection (existing behaviour)
  - **one live notification per target**: a new `turnComplete` for conversation X closes X's previous notification first
- **`ntfy.ts`** — `sendPush`, `pushServer`, `sendTestPush` and the `PushMessage` shape moved from `familiar/push.ts`. The code doesn't depend on Electron, so it stays unit-testable. `waitingLine` and the Familiar mapping stay in Familiar and become the content Familiar passes in.
- **`index.ts`** — `notify(req: NotifyRequest): void`. It:
  1. reads settings on every call, so edits apply at once
  2. applies the gate (N4) and the per-type, per-channel switches
  3. sends to the OS and/or ntfy
  4. falls back to a toast broadcast (N9)

```ts
// src/shared/notifications.ts
export type NotificationType = 'attention' | 'turnComplete' | 'turnError' | 'familiar' | 'wellbeing'

export interface NotifyRequest {
  type: NotificationType
  /** OS notification title/body; local only. */
  title: string
  body?: string
  /** ntfy content; built to N7 (no chat titles, prompts, output or file names). */
  push?: { title: string; message: string; priority?: number; tags?: string[] }
  /** What a click opens. Omitted → just focus the main window. */
  target?: { kind: 'conversation'; conversationId: string } | { kind: 'familiar' }
  /** Toast to broadcast when the OS refuses (N9). */
  fallbackToast?: { title: string; description?: string; color?: string; icon?: string }
}
```

- **IPC** — `notifications:notify` (renderer → main, fire-and-forget) and `notifications:activate` (main → renderer on click, carrying `target`). The renderer opens the conversation through the existing open-chat path. Preload exposes `window.api.notify`.
- **Familiar** — `familiar/notifier.ts` keeps its routing (tray badge, toast while you're looking, connector delivery) and calls `notify()` for the OS and ntfy halves. Its hidden-window test becomes the focus gate.

### 3.2 Event types and sources

| Type | Source (hook points from the 2026-11-03 audit) | Default OS | Default ntfy |
|---|---|---|---|
| `attention` | `chatStore.ingestPermissionRequest` (`stores/chat.ts:1445`). It covers tool permission prompts and `kleron_ask_user`, which emits a synthetic `agent:permission-request` (`requestKleronDecision.ts:101`). Also Familiar approvals and parked runs. | on | on |
| `turnComplete` | Renderer `turn:end` / `agent:complete` handling (`stores/chat.ts:1904`, `:1917`). Not `turn:waiting`. | on | on |
| `turnError` | Renderer `agent:error` → `completeAgentMessage(…, 'error')` (`stores/chat.ts:1907-1912`) | on | on |
| `familiar` | Familiar notices other than approvals and parked runs (finished, brief) | on | on |
| `wellbeing` | `stores/wellbeing.ts` `fireAlert` (`:259`): hydration, posture, Get Up, extreme usage, dynamic timers. Brutal mode still suppresses them. | on | off |

Chat events start in the renderer, because `chat.ts` is the one place every brand's events converge (Claude, Codex, Kiro, Antigravity and HTTP adapters each emit separately in main). The renderer calls `window.api.notify`, and main decides whether to show it. Read conversation state with the `*For(convId)` accessors, not the focused projections.

Wellbeing gets the most from this: today a break reminder is a toast in a window you aren't looking at. With the layer, it toasts while Kleron is focused and becomes an OS notification otherwise.

### 3.3 Settings

New Settings section `notifications` (`src/shared/settings/sections.ts`, plus `SECTION_COMPONENTS` in `SettingsContent.vue`), with a `SettingsNotifications.vue` tab:

1. **In-app** — toast position.
2. **Desktop** — master switch, "When" (`Only when Kleron isn't focused` / `Always`), and per-type switches.
3. **Phone (ntfy)** — enable, server, topic, token, "When", per-type switches, and Send test.

| Key | Type / default | Tier |
|---|---|---|
| `notifications.toastPosition` | enum (6 corners/edges) / `bottom-right` | `'ungated'` |
| `notifications.os.enabled` | boolean / `true` | `{ min: 'lite' }` |
| `notifications.os.when` | `'unfocused' \| 'always'` / `'unfocused'` | `'ungated'` (sub-setting) |
| `notifications.os.<type>` ×5 | boolean / per §3.2 | `'ungated'` (sub-setting) |
| `notifications.ntfy.enabled` | boolean / `false` | `{ min: 'nimble' }`: needs an external relay and phone app |
| `notifications.ntfy.when` | `'away' \| 'unfocused' \| 'always'` / `'away'` | `'ungated'` |
| `notifications.ntfy.<type>` ×5 | boolean / per §3.2 | `'ungated'` |
| `notifications.ntfy.server`, `.topic`, `.token` | secrets (`SECRET_SETTING_KEYS`) | — |

`away` means the screen is locked, or the system has been idle for 5 minutes (`powerMonitor.getSystemIdleState(300)`). When idle state can't be read, it falls back to `unfocused` (§7).

Record the ntfy `nimble` call in the Tier decisions table of [[spec-experience-modes]].

**Migration** (`src/shared/settings/migrate.ts`, following the `ouro.codexCloudEnvId` → `artifacts.codexCloudEnvId` pattern at `:208-217`: copy only if the target is absent, delete the source, run before the unknown-key sweep):

| From | To |
|---|---|
| `wellbeing.toastPosition` | `notifications.toastPosition` |
| `familiar.desktopNotifications` | `notifications.os.familiar` (`attention` keeps its default) |
| `familiar.push.enabled` | `notifications.ntfy.enabled`. If it was `true`, also set `notifications.ntfy.when = 'always'`, so existing Familiar users keep today's always-push behaviour. |
| `familiar.push.approval` ∨ `.parked` | `notifications.ntfy.attention` |
| `familiar.push.finished` ∨ `.brief` | `notifications.ntfy.familiar` |
| secrets `familiar.push.server` / `.topic` / `.token` | `notifications.ntfy.server` / `.topic` / `.token`: copy the raw `enc:v1:` / `plain:v1:` value. **Verify** the ciphertext isn't bound to the key name. |

The Wellbeing tab loses its toast-position control. The Familiar tab loses the ntfy fields (`SettingsFamiliar.vue:407-460`) and the desktop-notifications switch, and gains a one-line link to the Notifications section. IPC `familiar:pushTest` is replaced by `notifications:ntfyTest`.

Command palette: "Open Notification Settings", and "Send Test Notification" (fires one OS notification and, if enabled, one ntfy push, ignoring the gate).

### 3.4 Platform notes

- **Linux** — libnotify over D-Bus; nothing compositor-specific. Without a daemon, `isSupported()` can still report true. Card WS34-6 checks whether `failed` fires; if not, the toast fallback can't trigger and the Settings tab shows a hint ("No notification daemon answered").
- **Windows** — works unsigned in the installed NSIS build. In dev, `@electron-toolkit` sets the AUMID to `process.execPath`, so verify on an installed build. Focus Assist suppresses toasts silently.
- **macOS** — a probe tries ad-hoc signing (`mac.identity: '-'`). If notifications still fail, the real fix is a Developer ID plus notarization, deferred to the release-CI work (WS16). Until then, macOS gets the toast fallback. The Settings tab says so when the platform is macOS and the build is unsigned.

### 3.5 Toast placement over native views

- **Registry of native-view rectangles.** `useNativeViewOverlay` already measures its area and decides visibility. Add a module-level reactive map (session id → rect while the view is showing), so App.vue can see which screen regions are covered. No new store: it lives beside the composable that owns the data.
- **Corner choice.** App.vue computes the effective position. The order is: preferred; mirrored horizontally (left ↔ right); mirrored vertically (top ↔ bottom); diagonal. It takes the first corner whose toast region (the toaster's max width, about 400px, by roughly a third of the viewport height) doesn't intersect a visible native rect. The choice is made when the toaster goes from empty to non-empty and is held while any toast is open, so open toasts never jump.
- **Overlap freeze (fallback).** `useOverlayObserver` also watches the toaster viewport directly: it's mounted once, so the observer queries it rather than waiting for a `<body>` mutation. It exposes the bounding rects of open toasts (`data-state="open"`). `useNativeViewOverlay` adds a per-view swap reason, "an open toast intersects my area", to `useWebviewScreenSwap`'s existing `shouldSwap`, via a new optional ref so menus keep their global behaviour. The 250ms heartbeat re-checks while toasts animate or stack.

## 4. Card breakdown

| Card | Title | Depends on |
|---|---|---|
| WS34-1 | Notifications service, OS channel, focus gate | — |
| WS34-2 | Notifications settings tab + toast-position move | 1 |
| WS34-3 | Wire chat and wellbeing events | 1 |
| WS34-4 | Move ntfy out of Familiar into the layer | 1, 2 |
| WS34-5 | Toast placement that avoids native views | 2 |
| WS34-6 | Platform verification + macOS ad-hoc signing probe | 3, 4, 5 |

Order: 1, then 2 and 3 in parallel (no shared files: 2 is settings and UI, 3 is `chat.ts` and `wellbeing.ts`), then 4 and 5 in parallel, then 6. 2 and 4 both touch the settings schema and `migrate.ts`, so they stay serial.

## 5. Risks

- **Notification spam.** Several chats finishing together each ping. Mitigations: one live notification per conversation, and the focus gate. If it's still noisy, add a minimum turn duration (open question).
- **Background throttling.** A hidden renderer still processes IPC, so chat events still reach `notify`. Timers are throttled, so don't debounce notifications with renderer timers; coalesce in main.
- **Secret migration.** If ciphertext turns out to be bound to the key name, the secret move has to decrypt and re-encrypt in main (SecretsService) instead of running in `migrate.ts`.
- **Toast corner churn.** Holding the position while toasts are open prevents jumping, but the next toast can land in a different corner than the last. That's acceptable; it's the point.

## 6. Verification

- Unit tests:
  - the gate and the switch matrix in `index.ts`
  - ntfy (existing `push` tests move with the code)
  - the migration table
  - corner choice, as a pure function
- `npm run lint && npm run typecheck`; `__tests__/modes.test.ts` passes with the new keys.
- Manual, per platform (WS34-6):
  - turn finished, permission prompt, `ask_user`, agent error and wellbeing alert, each with Kleron unfocused
  - clicking a notification opens the conversation
  - ntfy test push
  - a toast with a Preview docked bottom-right moves to the left, or freezes only the overlapped view
  - Familiar approvals still badge the tray and push

## 7. Open questions

- **ntfy `away` on Wayland.** Chromium's idle-time readout on Wayland may always return 0. WS34-4 probes this. If it's unreliable, `away` degrades to locked-or-unfocused.
  - *WS34-4 (2026-11-05): not yet probed.* The card was built on Windows, so the Hyprland check is still open (carry it into WS34-6). Until it runs, `userAway()` treats a Wayland session (`XDG_SESSION_TYPE=wayland` or `WAYLAND_DISPLAY` set) as unable to report idle: `locked` and `idle` still count as away, but `active` falls back to "no Kleron window is focused". `unknown` falls back the same way on every platform. If the probe shows idle time works on Hyprland, drop the Wayland check in `src/main/services/notifications/index.ts`.
- **Minimum turn duration for `turnComplete`** (e.g. skip turns under 10s)? Not built; decide after use.
- **ntfy tier.** `nimble` is proposed; `lite` is the alternative if phone pushes should be part of the simplest mode.

## Related

- [[spec-familiar]] §5.8 (notices), [[spec-familiar-p3]] P9 (ntfy relay), [[spec-familiar-connectors]] (C1 Familiar-only, unchanged)
- [[spec-experience-modes]] (tier governance)
- [[spec-agent-driven-preview]] / [[spec-preview-hardening]] (native view overlay)
