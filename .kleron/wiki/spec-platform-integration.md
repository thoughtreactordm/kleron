---
title: 'Spec: Platform Integration (embed Kleron in Linux, macOS and Windows)'
created: '2026-10-31T04:41:36.585Z'
updated: '2026-12-29T02:27:52.598Z'
---
# Spec: Platform Integration (embed Kleron in Linux, macOS and Windows)

Workstream: proposed as a new phase of **WS22 Cross-Platform** (P1), not a new workstream. Card ids below are placeholders (`PLT-n`).
Status: **draft 2026-10-31**, from a Q&A in chat. Not yet reviewed, cards not cut.

## 1. Why

Kleron runs on three desktops but barely shows up in any of them. You reach it by switching to its window. Nothing outside Kleron can point into it, the taskbar and Dock don't show that an agent is working or waiting on you, and notifications can only bring the window forward.

This spec makes Kleron a good citizen of each OS, using surfaces the OS already has:

- **Links in.** A `kleron://` handler and a `kleron` command, so terminals, PRs, browsers, Shortcuts/Raycast and Familiar's push relay can open a card, doc, chat or folder.
- **Attention out.** Taskbar/Dock progress for running work, a flash or bounce when an agent is blocked on you, and notification buttons for approvals.
- **App-icon quick actions.** The Dock menu, jump list and `.desktop` actions.
- **Machine state.** Battery, lock, idle, network and heat as signals for routing and Familiar.
- **Per-OS gaps.** Packaging and distribution problems that stop Kleron feeling native (unsigned macOS build, arm64 only, snap confinement, Linux desktop metadata).

All of it is local and works offline (Golden Rule 3). Every piece degrades to what Kleron does today when an OS lacks the feature.

## 2. What exists today

| Piece | Where | Notes |
|---|---|---|
| Single instance | `src/main/index.ts` (`requestSingleInstanceLock`, `second-instance`) | A second launch only calls `showMainWindow()`. `--hidden` rides in the lock's `additionalData` because Chromium strips switches from `argv`. `argv` and `cwd` are ignored. |
| Link grammar | `src/renderer/src/utils/markdownObjectRef.ts` (WS31-68, done) | `kleron://<kind>/<target>` with kinds `file`, `doc`, `card`, `artifact`, `delegate`, `run`, `request`. `ObjectRef { kind, target, line? }`. These render as chips and never navigate. The module imports `@iconify/vue`, so main can't use it as is. |
| OS link handler | none | No `setAsDefaultProtocolClient`, no `open-url`, no `protocols` in `electron-builder.yml`. The ntfy push relay (WS31-80) ships with no click target until a handler exists ([[spec-familiar-p3]] open question 3). |
| Tray and badge | `src/main/window/WindowManager.ts` | Tray on Linux/Windows always. On macOS, a menu-bar template icon only while Familiar is on. `app.setBadgeCount`; Linux shows the count in the tray tooltip because its trays have no badge. |
| OS notifications | `src/main/familiar/notifier.ts` | Title and body only. Click shows the window. No action buttons. Visibility-aware routing (WS31-11). |
| Power | `src/main/platform/keepAwake.ts`, `familiarHostMain.ts` | `keepAwake` uses `powerSaveBlocker` / `systemd-inhibit`. `familiarHostMain` injects `onBattery` (`powerMonitor.isOnBatteryPower`) and `resume`/`unlock-screen` listeners into `FamiliarHost`. `index.ts` listens for `shutdown`. |
| Login start | `src/main/platform/loginItem.ts` | XDG autostart `.desktop` on Linux (with `APPIMAGE` path), `setLoginItemSettings` on macOS, Run key then Task Scheduler on Windows. **Writing a `.desktop` file from the app already has a home here.** |
| Packaging | `electron-builder.yml` | Linux: AppImage, snap, deb; `category: Utility`, `maintainer: electronjs.org`. macOS: arm64 dmg only, `identity: null`, `notarize: false`, `hardenedRuntime: false`. Windows: NSIS. `publish.url` is a placeholder (WS16). |

Planned specs this one touches:

- [[spec-kleron-capture]] (draft) plans a shared **external-intent bridge** and pairing module (C4), the `kleron-send` CLI with "Add to PATH" (CAP-7), and the optional global hotkey (CAP-8). Links and the `kleron` command reuse the bridge and the PATH installer rather than building their own (P5, P6).
- [[spec-agent-sandboxing]] (draft) owns execution targets (Layer B). WSL belongs there as a target kind, not here (§4.8).
- [[spec-familiar-p3]] WS31-80 (ntfy relay) gets its click target from PLT-3.

## 3. Decisions

| # | Decision | Why |
|---|---|---|
| P1 | **A phase of WS22, label `os-embed`.** Not a new workstream. | WS22 is already "the platform layer". Its backlog cards (`src/shared/platform.ts`, `environment.ts`, `resolveExecutable`, pty helper) are the foundation this builds on. |
| P2 | **One link grammar.** OS links use the WS31-68 `kleron://<kind>/<target>` forms. The parsing and formatting half of `markdownObjectRef.ts` moves to `src/shared/objectRef.ts`; icons and chip rendering stay in the renderer. New kinds: `chat`, `approval`, `open` (§5). | DRY. Familiar already writes these links, so the same text becomes clickable from a terminal or a PR. |
| P3 | **Links navigate, they never act.** A link can open a card, doc, chat, artifact, run, request or approval, or a file in the editor. `open?path=` (a folder) asks before adding or switching a workspace. Nothing that sends, approves, writes or runs is reachable from a link. | Any web page or app can fire a `kleron://` URL. Opening is harmless; acting is not. |
| P4 | **Only packaged builds claim the scheme.** `app.isPackaged` gates `setAsDefaultProtocolClient` and the AppImage URL-handler `.desktop` file. | Dev builds run alongside the packaged app and must not steal its links. |
| P5 | **Links reach the renderer through the external-intent bridge.** The one from [[spec-kleron-capture]] C4. Whichever of Capture, Remote or this spec lands first builds it. | One renderer path for "something outside asked Kleron to show X". |
| P6 | **One bundled CLI.** Locate the executable directly from Desktop. Offer optional PATH registration shared with CAP-7. Keep `kleron <path>` and `kleron <url>` for opening folders and links alongside commands that can run without a window. Resolve the capture subcommand under open question 1. | Hosting must work without shell setup. Reuse one installer. |
| P7 | **Notification buttons: Open and Deny. Approve stays in Kleron.** On Windows, buttons fire a `kleron://approval/<id>?action=deny&n=<nonce>` protocol activation, and the nonce is single-use and minted by `notifier.ts`. That is the one exception to P3. | Matches P9 of [[spec-familiar-p3]] ("approving still happens in Kleron"). Approving needs the grant details on screen; denying doesn't. |
| P8 | **Host state is a signal, not a policy.** One main-side `HostState` (battery, lock, idle, online, thermal) grows out of the `onBattery`/`resume`/`unlock-screen` injection already in `familiarHostMain.ts`. Consumers (routing profiles, notifier) decide what to do. | No second set of `powerMonitor` listeners. |
| P9 | **Native surface per OS, no fake parity.** When an OS lacks a feature, Kleron degrades to today's behaviour (click to open, tooltip count). No custom in-app imitation of a missing OS feature. | Keeps the code small and honest. |
| P10 | **Probe first.** PLT-1 settles the per-OS facts in §4 before any build card starts. | Several Electron behaviours below differ by package type and desktop environment. |

## 4. Design

### 4.1 Link handler (main)

- **Registration.** `electron-builder.yml` gains `protocols: [{ name: Kleron, schemes: [kleron] }]`. That covers the macOS `CFBundleURLTypes`, the deb/snap `.desktop` `MimeType=x-scheme-handler/kleron` and the Windows registry. The AppImage has no installer, so on launch it writes `~/.local/share/applications/kleron-url.desktop` and runs `xdg-mime default`, reusing the `.desktop` writer in `loginItem.ts`.
- **Delivery.** macOS: `app.on('open-url')`, registered before `ready`. Windows and Linux: the URL arrives in `second-instance` `argv`, or in `process.argv` on a cold start. One `handleExternalArgs(argv, cwd)` function covers all three and also handles `kleron <path>`.
- **Parse, then route.** `parseKleronLink` (shared) runs in main, and unknown or malformed links are dropped with a diagnostics log line. Valid links show the window and go through the intent bridge (P5). The renderer opens the target with the same handlers chips use. An `open` link shows a confirm toast with **Open as workspace** and **Add to this workspace**.

### 4.2 `kleron` command and startup

Follow [[charter-kleron-cloud]] §2. Desktop and the standalone distribution share one CLI. The installed app must work without a separate CLI installation. Keep `kleron .` relative to the caller’s working directory and preserve the link handling in §4.1. A local status query should attach to existing work without opening another window or starting a second scheduler.

Offer optional command registration from Settings or the palette. Reuse packaged commands where available, check for name conflicts and preserve the user’s existing PATH choices. Test macOS, Linux package formats and Windows NSIS separately.

Keep launch at login, close to tray, keeping the machine awake and running after Desktop quit independent. Starting the runtime in the background must not enable network access. When background work is off, preserve the current quit behaviour. Reopening Desktop should attach to an existing runtime when one is present.

### 4.3 Copy link

Card popover (reuse `KanbanCardPopover`), chat header, wiki doc header and artifact menu each gain **Copy link**, plus palette entries. The output is `formatKleronLink(ref)`.

### 4.4 Taskbar progress and attention

- **Progress.** `win.setProgressBar` while any chat turn, delegate job or Familiar run is active. Indeterminate (`2` on Windows, `-1` clears) unless the work reports real progress. Windows taskbar and macOS Dock natively. Linux through the Unity launcher API, which KDE Plasma and Dash-to-Dock honour, only if `desktopName` matches the installed `.desktop` file (PLT-1 checks this).
- **Attention.** When a permission prompt or Familiar approval arrives and the window isn't focused: `win.flashFrame(true)` (Windows taskbar flash, Linux urgency hint) and `app.dock.bounce('informational')` on macOS. Cleared on focus.
- **Badge on Linux.** If PLT-1 shows `app.setBadgeCount` reaches the Unity launcher entry, the tooltip-only fallback in `WindowManager.ts` becomes the second choice.

### 4.5 Notification actions

- **macOS:** Electron `Notification` `actions` (Open, Deny), handled in `notifier.ts`.
- **Windows:** `toastXml` with `activationType="protocol"` buttons that fire the P7 nonce URL, which lands in `handleExternalArgs`.
- **Linux:** Electron's Linux notifications take no buttons. Calling `org.freedesktop.Notifications` over D-Bus directly would add a dependency, so v1 stays click-to-open (P9) unless PLT-1 finds Electron 39 supports actions there.
- The ntfy relay (WS31-80) uses `kleron://approval/<id>` (no action) as its click URL.

### 4.6 App-icon quick actions

| OS | Surface | Entries |
|---|---|---|
| macOS | `app.dock.setMenu` | New chat, Familiar on/off, up to 5 recent workspaces |
| Windows | `app.setJumpList` (Tasks + a custom "Recent workspaces" category) | Same, as `kleron` launch arguments or links |
| Linux | `.desktop` `Actions=` via electron-builder `linux.desktop` | New chat (static). Recent workspaces aren't possible in a static file. |

Recent workspaces come from the WS19 workspace store, not a new list.

### 4.7 Host state

`HostState` lives in `src/main/platform/hostState.ts`. `familiarHostMain.ts` switches its `onBattery`/listener injection to it.

- **Routing.** A routing profile ([[routing-profiles]]) can name conditions such as "on battery → skip `local` tier" or "offline → `local` only". Profiles own the policy; `HostState` only reports.
- **Familiar notices.** A locked screen counts as "away", the same as a hidden window, so approvals go to the OS notification and the push relay even if the window is open.
- **Thermal** (macOS `thermal-state-change`) is reported but used by nothing in v1.

### 4.8 Per-OS gaps

**Linux**
- `.desktop` metadata: `category: Development`, a real `maintainer`, and `desktopName` set (needed by §4.4).
- **Snap:** strict confinement probably blocks spawning host agent CLIs, reading `~/.claude`/`~/.codex`, and PTYs. PLT-1 confirms it. If confirmed, either drop the snap target or request `classic` (needs store review); open question 3.
- Flatpak is out of scope (it would need `flatpak-spawn --host` everywhere).

**macOS**
- Universal or x64 build: node-pty already rebuilds per arch. Piper and whisper ship only `darwin-arm64` binaries, so x64 needs those built and added to `resources/`.
- Signing and notarization need an Apple Developer ID; open question 2. Without them, users get a Gatekeeper warning on first launch.
- **Touch ID for one-shot grants** (`systemPreferences.promptTouchID`), off by default. It confirms in Kleron that the owner is present; it doesn't replace the grant UI.

**Windows**
- **WSL** is the biggest Windows gap (repos and CLIs living inside a distro; Claude's sandbox is WSL2-only). It belongs in [[spec-agent-sandboxing]] Layer B as a `wsl` target kind (`wsl.exe -d <distro> --cd … --`). It conflicts with S2 (same-path mounts): `C:\repo` is `/mnt/c/repo` inside WSL. Raised there as an open question, not decided here.
- Optional polish: `backgroundMaterial: 'mica'` (needs a check against the theme token layer), a taskbar thumbnail **Stop** button (`setThumbarButtons`), and an overlay icon for "waiting on you" (`setOverlayIcon`).
- Code signing (no SmartScreen warning) and a winget manifest belong with WS16 release CI.

## 5. Data shapes (draft)

```ts
// src/shared/objectRef.ts — moved from renderer/utils/markdownObjectRef.ts.
// Icons, chip rendering and auto-detection stay in the renderer.
export type ObjectRefKind =
  | 'file' | 'doc' | 'card' | 'artifact' | 'delegate' | 'run' | 'request' | 'tool'
  | 'chat'      // new: conversation id
  | 'approval'  // new: Familiar approval id
  | 'open'      // new: folder path; never rendered as a chip, OS links only

export interface ObjectRef {
  kind: ObjectRefKind
  target: string
  line?: number
}

/** Kinds a `kleron://` link may name (tools are detected, never linked). */
export const LINKABLE_KINDS: ReadonlySet<ObjectRefKind>

export function parseKleronLink(url: string): ObjectRef | null
export function formatKleronLink(ref: ObjectRef): string

// src/shared/externalIntent.ts — owned by the C4 bridge; this spec adds:
export type ExternalIntent =
  | { type: 'open-ref'; ref: ObjectRef; source: 'link' | 'cli' | 'notification' }
  | { type: 'open-folder'; path: string; source: 'link' | 'cli' }
  | { type: 'deny-approval'; approvalId: string; nonce: string } // P7, main-validated
  // …capture intents from spec-kleron-capture

// src/main/platform/hostState.ts
export interface HostState {
  onBattery: boolean
  locked: boolean
  idleSeconds: number
  online: boolean
  thermal?: 'nominal' | 'fair' | 'serious' | 'critical' // macOS only
}
export function getHostState(): HostState
export function onHostStateChange(cb: (s: HostState) => void): () => void
```

## 6. Settings, palette, tiers

| Key | Default | Tier | Notes |
|---|---|---|---|
| `os.taskbarProgress.enabled` | true | `{ min: 'lite' }` | §4.4 progress |
| `os.attention.enabled` | true | `{ min: 'lite' }` | Flash or bounce on prompts and approvals |
| `os.notificationActions.enabled` | true | `'ungated' // sub-setting of familiar.desktopNotifications` | §4.5 |
| `os.touchIdGrants.enabled` | false | `{ min: 'advanced' }` | macOS only; hidden elsewhere |

There is no setting for the link handler. Packaged builds always register it (P4), and P3 keeps it harmless. Every key gets a control in the matching `components/settings/` tab (a new "System" section of the General tab, unless review prefers its own tab).

Palette: **Install `kleron` command**, **Copy link to current chat / card / doc**, **Open kleron:// link…** (paste a link).

## 7. Security model

- Links are untrusted input from any app or web page. They are parsed in main against `LINKABLE_KINDS`, length-capped and logged. Unknown ids open a "not found" toast, never a fallback search that might run something.
- `open` links never switch the workspace without the confirm toast.
- The only acting link is the notification Deny (P7). Its nonce is random, single-use, bound to one approval id and expires with the notification. A forged or replayed Deny is dropped.
- Touch ID is an extra check on top of the grant UI, never a replacement.
- No listening sockets are added. Links ride on the OS's own URL dispatch. Capture's loopback server stays separate ([[spec-kleron-capture]] C3).

## 8. Cards (proposed)

| Card | Scope | Depends on |
|---|---|---|
| PLT-1 | **Probe.** Per OS and package type (AppImage, deb, snap, dmg, NSIS): scheme registration and delivery on cold and warm start; `setProgressBar` and `setBadgeCount` on GNOME, KDE and Hyprland with `desktopName`; Electron 39 notification `actions` and `toastXml` buttons; snap strict confinement spawning `claude` and a PTY; `promptTouchID` on an unsigned build. Write findings into this spec. | none |
| PLT-2 | **Shared link grammar.** Move parse/format into `src/shared/objectRef.ts` with tests, add `chat`, `approval`, `open`, and keep chips behaving exactly as WS31-68 built them. | none |
| PLT-3 | **Link handler.** `protocols` config, `isPackaged` registration, the AppImage URL `.desktop` writer (shared with `loginItem.ts`), `open-url` + `handleExternalArgs`, the intent bridge (build it, or adopt C4's), the folder confirm toast. Unblocks the WS31-80 click target. | PLT-1, PLT-2 |
| PLT-4 | **`kleron` command.** Locate the bundled CLI and offer optional PATH registration with CAP-7. Verify folder and link handling. | PLT-3 |
| PLT-5 | **Copy link.** Card popover, chat header, doc header, artifact menu, palette. | PLT-2 |
| PLT-6 | **Progress and attention.** §4.4, the two settings keys with tiers, the Linux badge path if PLT-1 allows. | PLT-1 |
| PLT-7 | **Notification actions.** §4.5 per OS, nonce minting and validation, the `ungated` key. | PLT-3 |
| PLT-8 | **App-icon quick actions.** Dock menu, jump list, `.desktop` actions, fed from the WS19 workspace store. | PLT-3 |
| PLT-9 | **Host state.** `hostState.ts`, move `familiarHostMain` onto it, locked-means-away in `notifier.ts`, routing-profile conditions. | none |
| PLT-10 | **Linux packaging.** `.desktop` metadata, `desktopName`, the snap decision from PLT-1. | PLT-1 |
| PLT-11 | **macOS build.** x64 Piper/whisper binaries and a universal (or second x64) dmg. Signing and notarization once open question 2 is answered. | none |
| PLT-12 | **Touch ID grants (macOS).** §4.8, the `advanced` key. | PLT-1 |
| PLT-13 | **Windows polish (optional).** Mica check, thumbnail Stop button, overlay icon. | PLT-6 |

Order: PLT-1 and PLT-2 first, then PLT-3, then PLT-4..8 in any order. PLT-9..11 can run beside them. PLT-12 and PLT-13 come last and can be cut.

## 9. Open questions

1. **`kleron-send` vs `kleron send`.** Fold Capture's CLI into the one shim as a subcommand? That changes CAP-7.
2. **Apple Developer ID.** Pay for signing and notarization ($99/yr), or keep shipping unsigned with first-launch instructions?
3. **Snap.** Drop it, request `classic`, or keep strict if PLT-1 surprises us?
4. **Approve from a notification.** P7 says no. Should low-risk tiers (e.g. a local-only grant) be allowed later?
5. **Linux notification buttons.** Is D-Bus `org.freedesktop.Notifications` worth a dependency, or is click-to-open fine on Linux?
6. **WSL vs S2.** Raised in [[spec-agent-sandboxing]]: allow a path-mapping exception for the `wsl` target, or keep WSL out?

## 10. Out of scope

- A separate Familiar service remains out of scope. The shared runtime design owns headless execution, shutdown and recovery (§4.2).
- Global hotkey and selection capture: [[spec-kleron-capture]] CAP-8.
- Agent sandboxes and execution targets, including WSL: [[spec-agent-sandboxing]].
- Auto-update, release CI, Windows signing, winget: WS16.
- Desktop search providers (GNOME Shell, KRunner, Spotlight), file-manager "Open in Kleron" entries and Flatpak. Revisit after PLT-4. The Explorer context-menu registry entry is cheap and could join PLT-4 if wanted.

## Related

[[spec-kleron-capture]] · [[spec-agent-sandboxing]] · [[spec-familiar-p3]] · [[spec-familiar]] · [[spec-kleron-remote]] · [[spec-experience-modes]] · [[ws19-workspaces]]
