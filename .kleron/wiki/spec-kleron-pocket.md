---
title: 'Spec: Kleron Pocket (the Android app for Hub, Spaces and Familiars)'
created: '2026-12-06T00:00:00.000Z'
updated: '2026-12-06T00:00:00.000Z'
---
# Spec: Kleron Pocket (the Android app for Hub, Spaces and Familiars)

**Status:** exploration draft, 2026-12-06. Nothing is cut; every decision below is marked *proposed* and waits on the owner, except M17 (the toolchain), which the owner chose on 2026-12-06. Android only; §7 records what an iOS app would cost separately.
**Supersedes:** the product layer of [[spec-kleron-remote]] (its §3.5 screens, D6, D9, D10) and, now that there is no web app, its D4 and the cookie half of D11 (§8).

## 1. Premise

A phone is not a small desktop. It is a device you glance at in a queue, and it has exactly three things to offer Kleron that the desktop does not: it is with you, it can interrupt you, and it has a camera and a microphone.

So Pocket is not Kleron streamed to a phone. **Pocket is the Hub with the grid taken out.** The Hub already does the distilling: a Spaces rail of live status, a Needs-you inbox, a Squad box. Take away the panel grid — which a phone cannot hold and should not pretend to — and what is left is already phone-shaped. What remains are three verbs, and the surface has no fourth:

| Verb | What it is | Why a phone |
|---|---|---|
| **Decide** | A closed set of typed decisions, one tap each | They are bounded, they block work, and they are what you are away from |
| **Watch** | Spaces, Familiars and jobs as status and outcomes | A glance, not a read-through |
| **Capture** | A thought, a photo, a voice note, a shared link | The phone is the best capture device you own |

**There is no transcript view, ever.** A chat's job on a phone is to produce a decision or an outcome; both are cards. Text input exists only attached to one of them: a hint on a stuck job, a reply to an ask, a steer, a capture. The escape hatch for anything that genuinely needs a thread is **Open on desktop**.

### 1.1 This shape already ships

The strongest argument for it is that Kleron is already doing it, in the wrong place. The squad's asks are a closed, typed union with a fixed action set per kind (`src/shared/familiar/squad.ts`), rendered as buttons by the Discord adapter (`src/main/familiar/squad/squadConnector.ts`, [[spec-familiar-squad]] U30/U31, WS37-21): route picks one of two avatars, `post` offers Send/Edit/Dismiss, `spend` offers Allow once/Wait, `delete` offers Delete/Keep, `stuck` offers Move to To Do. Answering from your own account counts as you, so R14 is satisfied.

Discord is a chat app being used as a form. Pocket is that same contract with a surface built for it, on a device you own.

### 1.2 Why it is also the cheaper build

[[spec-kleron-remote]] D6 relays every chat mutation to the renderer, because the renderer turns `parser:event` into rows and persists them. A transcript surface cannot avoid that. A distilled surface mostly does not need it — almost everything Pocket shows is main-side state that already exists, because the Hub's own cross-space tools needed it first:

| Pocket surface | Main-side source today | Renderer? |
|---|---|---|
| Squad asks and their actions | `squadAsks.ts`, `handBacks.ts`, `squad:act-ask` | No |
| Jobs: state, branch, PR, landing, stuck reason | `SquadHost.ts`, `landJob.ts`, `squad.db` | No |
| Familiar roster and per-Familiar state | `SquadRoster.ts`, `squadStatus.ts` | No |
| Allowance, quota reserve, next slot, today's brief | `squadStatus.ts` (`squadSummary`), `squad_briefs` | No |
| Spaces, live status, board counts, attention | registry + the status cache in `src/main/kleron-tools/spaces.ts` | Cache is renderer-fed (§6, risk 1) |
| Board read and write | `KanbanService` through `kanbanFor` | No |
| Wiki read | `WikiService` through `wikiFor` | No |
| Answering a chat permission prompt | `AgentSessionService.respondToPermission` | No, but the pending set is renderer-held (M2-2) |
| Capture into a draft or a pin | `supervise`, `ContextCard` | Yes, for pin and draft |

Two new pieces on the Kleron side, not a parallel state machine: a main-side registry of pending permission requests so one can be answered by id, and a freshness stamp on the status cache. Everything else is a second reader of the seam Familiar and the Hub tools already built (`toolRoot`, `kanbanFor`, `wikiFor`, `setSpaceStatusReports`), which is golden rule 1 working as intended.

### 1.3 What a native app changes

The web app was propping up three inherited decisions, and dropping it reopens all three — two of them in Kleron's favour.

- **Plain-LAN reach was ruled out only by the browser.** [[spec-kleron-remote]] D1 chose Tailscale partly because an `http://192.168…` origin is not a secure context, so a web app there could install no service worker and take no push. A native app does not care. Tailscale stays the v1 transport (M14) but now on its merits — identity and TLS you already have — not because nothing else was possible.
- **Push no longer needs a browser vendor.** Web Push meant VAPID through Google's push service. A native app can take **UnifiedPush**, for which **ntfy is a distributor** — and `src/main/services/notifications/ntfy.ts` already publishes ntfy pushes. With ntfy self-hosted on the tailnet, a wake-up crosses no third party at all. That is strictly better than the PWA story and it is mostly code you have (M18).
- **The desktop no longer serves the app,** so D4 dies and version skew becomes a real problem the web app got for free (M19).

And it buys three things the web could not: a **home-screen widget**, a **Quick Settings tile**, and **inline reply from the notification shade** — which is exactly the hint field on a stuck job.

## 2. Proposed decisions

### Product

| # | Decision |
|---|---|
| M1 | **Pocket is Decide, Watch and Capture. No transcript view.** Not a reduced chat client and not a panel grid. A thread is reachable only as Open on desktop. |
| M2 | **The Hub minus the grid is the information architecture.** Five screens: **Now**, **Spaces**, **Familiars**, **Board**, **Capture**. Now is home. |
| M3 | **A space's screen is its peek, promoted.** [[spec-hub]] H7's peek body (agents and current step, pending approval, dev servers, board counts) was already designed as the compact read of a space. On a phone it is the whole screen. Tapping a space never opens a chat. |
| M4 | **Every decision is a purpose-built control for its kind,** never a message bubble with buttons under it. The kinds are the existing union (§4.1); a kind Pocket cannot answer says so and offers Open on desktop. |
| M5 | **Pocket may start work only in bounded forms:** hand a card to a Familiar, retry a stuck job with a hint, capture into Agent To Do, send a steer to a running job. It may **not** start a free-form agent turn with an arbitrary prompt in a space. Bounded starts inherit the squad's caps, worktrees, hooks and hard lines; a free-form start inherits nothing and is where the risk lives. |
| M6 | **Decisions are never queued offline.** A decision that cannot reach the gateway fails loudly and is not replayed later. A stale Allow landing an hour after you tapped it is worse than no answer. Asks carry their age on the card, and an expired one is shown as expired. |
| M7 | **Reads are cached, decisions are not.** The app keeps the last Now snapshot and shows it marked stale with its age. It never holds a pending write. |
| M8 | **Every decision carries the ask id and an idempotency key.** Answering twice (from the shade and from the app) is a no-op, and the second answer reports who answered and when, as the Discord adapter already does ("Sent by @you from Discord, 14:02"). |
| M9 | **The shade is a first-class surface, not a doorbell.** Up to three notification actions answer an ask without opening the app, and `RemoteInput` inline reply covers the text answers: a hint on a stuck job, a steer, an edited `post` (§5.3). |
| M10 | **The phone is a real device for Preview.** A space's screen lists its dev servers and opens one over the tailnet in a Custom Tab, so you check your app on actual phone hardware from the space it belongs to. No chat involved; it is the clearest thing a phone can do that a desktop cannot. |
| M11 | **Capture is the phone's own verb, not a port.** Text, dictation, camera, and `ACTION_SEND` intent filters so any Android app can share into Kleron. Destinations: a card in Agent To Do (routed like any card), a draft pinned to a space, or a hand-off to a Familiar. Per [[spec-kleron-capture]] C7 the attached content is fenced as data; the typed prompt counts as owner text because you wrote it on your own device. |
| M12 | **`merge` becomes a real squad ask kind,** and Pocket is why. [[spec-familiar-squad]] §8 as-built records that a merge ask with a Merge button is still an open decision. A merge is one bounded choice with a title, a diffstat, a CI result and a link: the best card on the phone, and the thing most worth doing from a queue. It lands in desktop Needs you too (open question 2). |
| M13 | **The Hub chat is exposed as a one-shot question, not a thread.** You ask ("what is blocking kleron-site?"), you get an answer card. It uses the Hub's read tools and the `space` argument ([[spec-hub]] H30), makes no PM writes from the phone, and keeps no history. If one-shot proves too thin, the answer is a better card, not a transcript (open question 6). |
| M20 | **A glanceable widget and a Pause tile.** A Glance home-screen widget shows the Needs-you count and the oldest item, with its primary action inline. A `TileService` Quick Settings tile toggles **Pause squad**. These are Watch and Decide at their smallest, and they are the clearest answer to "why not a web app". |

### Platform and plumbing

| # | Decision |
|---|---|
| M14 | **Transport is inherited, with its reasoning corrected.** [[spec-kleron-remote]] D1 (Tailscale only), D2 (never behind Funnel), D3 (JSON over HTTPS plus SSE), D5 (reads from main's services), D7 (board writes through `KanbanService`), D8 (the `onBroadcast` tap), D13 (the open PM root) and D14 (relabel Claude Remote Control) carry forward. D1 now stands on identity and TLS rather than on secure-context rules (§1.3); LAN with a pinned certificate becomes a genuine backlog item instead of an impossible one (§9). |
| M15 | **Isolation and gating are inherited:** a self-contained `src/main/remote/` that nothing in core imports, off by default, `tier: { min: 'advanced' }`, and the pairing and token module shared with Capture per [[spec-kleron-capture]] C4. |
| M16 | **Pocket looks like an Android app, not like Kleron.** Material 3 with dynamic colour, Android's own navigation, type scale and gestures. Golden rule 2 is about `@nuxt/ui` in the renderer and does not reach here; faking Kleron's desktop theme on a phone would be the same mistake as faking its panel grid. One Kleron tie: the Familiar avatars, drawn from the kit's SVGs (the Discord adapter already rasterizes them, `rasterizeAvatar.ts`). |
| M17 | **Kotlin and Jetpack Compose** (owner, 2026-12-06), in a Gradle project at `pocket/` in this repo. In-repo keeps the protocol fixtures (M19) next to the schema and lets one CI run both sides; its workflow is separate and does not gate `npm run lint`, `typecheck` or `test:run`. This accepts the costs [[spec-hub]] H39 declined for a Rust helper — a second toolchain and protocol types in two languages — deliberately, because widgets, tiles and shade actions are the reason not to ship a web app, and M19 is how the second cost is paid. |
| M18 | **Push is UnifiedPush, delivered by ntfy, with no Google dependency.** The app registers with the user's distributor and hands Kleron its endpoint at pairing; the desktop publishes to it through the existing ntfy path. Self-hosted ntfy on the tailnet is the recommended setup and crosses no third party; `ntfy.sh` is the fallback. Payloads stay content-free per [[spec-notifications]] N7 either way, because a fallback distributor is a relay. A push only ever wakes the app, which then fetches over the tailnet — there is no long-lived background connection (§5.2). |
| M19 | **The wire protocol's contract is shared fixtures, not generated code.** zod schemas in `src/shared/remote/` stay the source of truth, and hand-written `kotlinx.serialization` models sit opposite them. Committed golden JSON fixtures in `src/shared/remote/__fixtures__/` are parsed by both vitest and the Kotlin tests, so drift fails a build on whichever side moved. For an API this size that catches real drift with no codegen pipeline to keep; revisit codegen only if the surface grows past roughly 20 endpoints. |
| M21 | **The app and the desktop ship separately, so the protocol is versioned.** `GET /api/session` returns an integer `protocol`. Changes within a version are additive only. The app supports the current version and the one before it; outside that it refuses to talk and says which side to update, naming the version it saw. |
| M22 | **Pairing is a QR scan, and the token lives in the Keystore.** The desktop's existing QR modal (`qrcode`, reused from `RemoteControlModal.vue`) encodes the gateway origin and a single-use code; the app scans it, so there is no URL to type — a small win the web app could not have. The device token is a bearer token in an `Authorization` header, held in Keystore-backed storage. There are no cookies, so D11's cookie and CSRF half is dropped and the Origin guard goes with it; scopes, hashed storage, last-seen and revoke all stand. |
| M23 | **Opening Pocket needs the device's own lock.** `BiometricPrompt` with device-credential fallback, on cold start and on return from background after a timeout. It can start agent work on your machine, so a found phone should not be enough. A shade action is covered by the lock screen itself. |
| M24 | **Distribution is a signed APK on GitHub Releases,** checked for updates in-app against the releases API, with the signing key held outside the repo. A personal tool for one developer does not need review queues. Play Store or F-Droid stay open if it ever leaves your own phones (open question 3). |

## 3. Screens

### 3.1 Now (home)

One ranked stack, in three bands. No tabs, no inbox-versus-feed split.

1. **Needs you**, in the desktop's order ([[spec-familiar-squad]] U2): a collapsible group per Familiar in strip order, then the app's routing asks, then your own chats' prompts; oldest first within each. Each row is its kind's control (§4.1), answerable in place.
2. **In flight**: jobs running, with elapsed time and current step; spaces with a turn running; what is parked and why (pause, quota reserve, spent allowance), carrying the Squad box's one-reason-at-a-time banner (U18).
3. **Since you looked**: PRs opened, cards landed, jobs stuck, today's brief. One line each with a link, which is already exactly what the brief's `## Overnight` section produces (U35) — so Pocket renders the brief rather than inventing a second digest.

Below the stack: the Squad box's meters (allowance, quota) and **Pause squad**, and the one-shot Hub question (M13). Pull-to-refresh; otherwise SSE keeps it live while the app is open.

### 3.2 Spaces

The strip as a list: mark or monogram, name, status dot, one line of what is running, board counts. Order follows `orderStrip` / H19 (pins fixed, then longest-waiting). Tap opens the space's screen (M3): its peek body, its own Needs-you items, its board counts as links, its recent jobs, and its dev servers (M10). Actions are the peek's: Suspend, and Open on desktop. No Close from the phone (open question 4).

### 3.3 Familiars

The roster as cards with the five states (`idle | working | waiting | needs-you | paused`) from `SquadFamiliarStatus`, plus per-Familiar pause. Tap gives the Familiar's screen:

- what it is doing now, with the job's title, branch, elapsed time and current step;
- **recent work**: its job lines (`SquadJobLine`, events `started | in-review | done | stuck | asked | steered | taken-over`) as outcome cards with Open PR, Open card, Give a hint and retry;
- a **steer** field, labelled as a steer and not a composer. A steer behaves exactly as the desktop's does (U15): mid-turn it joins the job chat's queue and lands at the turn's end.

Its thread is not rendered. Job lines are the thread's load-bearing content and they are already typed parts; the talk around them is what Open on desktop is for.

### 3.4 Board

Columns as a segmented control, not a kanban grid. The two columns that matter off-desk lead: **Agent To Do** and **In Review**. A card's sheet holds title, body, workstream and labels, and the off-desk actions: **Hand to <Familiar>** (R9's drag, as a picker, with Jev's routing reason shown), Move column, and on an In Review card, **Merge** (M12, R14).

### 3.5 Capture

One compose surface: text, dictation, camera or gallery, and whatever arrived through a share intent. Destination is picked on the phone, because you are holding it: a card in Agent To Do, a draft pinned to a space's chat, or a hand-off to a Familiar. Reuses `ContextCard` types with no new kind ([[spec-kleron-capture]] C8). A share intent opens straight into this screen with the payload attached.

## 4. The decision model

### 4.1 Kinds and controls

| Kind | Source | Control in the app | In the shade |
|---|---|---|---|
| `route` | `SquadRouting`, Jev below `routingConfidence` | The two offered Familiars as avatar buttons; the answer feeds routing memory (U29) | Two actions |
| `post` | job wants to post as you | The draft, with Send, Edit then send, Dismiss | Send, Dismiss, inline-reply to edit |
| `delete` | job wants to delete outside its worktree | What and where, with Delete, Keep | Keep, Delete |
| `spend` | past the shared allowance | Why and the amount, with Allow once, Wait, Raise | Allow once, Wait |
| `stuck` | three failed tries, or you stopped it | The reason, with Give a hint and retry, Move to To Do, Got it | Inline-reply the hint, Move to To Do |
| `handoff` | depth-of-one hand-off (R33) | The card it wants to file, with File it, Dismiss | File it, Dismiss |
| `memory` | an "about you" write | The entry, with Keep it, Forget it | Keep it, Forget it |
| `permission` | a chat's tool call | Tool and target, with Allow, Deny (M2-2) | Allow, Deny |
| `merge` | *new* (M12) | Title, diffstat, CI result, with Merge, Open PR, Not yet | Merge, Not yet |
| `ask_user`, plan review | `kleron_ask_user`, `ExitPlanMode` | **Not answerable.** The question, and Open on desktop — these need the thread's context, as H36 already rules | Open only |

`SquadAskView` is already render-ready (`id`, `ask`, `familiar`, `spaceId`, `label`, `job`, `options`, `error`, `createdAt`). Pocket adds no view model of its own. Android shows at most three actions, so every kind keeps its safe choice first and the destructive one last, and Open is always reachable by tapping the body.

### 4.2 Answering

A decision is `POST /api/asks/:id/answer` with the chosen action, an idempotency key, and the snapshot version the card was drawn from. Main runs the same `actOnAsk` / `routing.answer` / `moveStuckToTodo` the desktop and Discord call. A stale version answers anyway if the ask is still open, and reports it if not (M8). Take over and Raise allowance, which need the desktop, are shown disabled with the reason, as WS37-21 already does for Discord.

## 5. Android

### 5.1 Shape

One Compose activity with five destinations, Material 3 and dynamic colour (M16). Networking is OkHttp with an SSE source while the app is foregrounded; Kotlin serialization against M19's fixtures. Pairing uses CameraX with a barcode scan (M22). Tailscale's own Android client is the only prerequisite, and always-on VPN is the expected setup.

### 5.2 Waking up (M18)

UnifiedPush: the app registers with the distributor on the phone, hands Kleron the endpoint at pairing, and the desktop publishes to it through the ntfy path it already has. A push carries a type line, the Familiar and the space, never a job title, an ask's text, file names or a diff (N7). The app then fetches the detail over the tailnet.

There is deliberately **no long-lived background connection**. Android's foreground-service rules make a persistent socket unreliable and expensive, and a push plus a fetch gives the same result with none of that. The cost is that a wake-up needs the distributor to be reachable; with ntfy self-hosted on the tailnet that is the same condition as everything else in the app.

### 5.3 The shade (M9)

- **Actions** answer an ask from the shade, with the app never opening. The worker POSTs to the gateway and rewrites the notification with the outcome and who answered (M8).
- **Inline reply** (`RemoteInput`) covers the text answers: the hint on a stuck job, a steer to a running job, an edited `post` draft. This is the piece a web app simply does not have, and it is what makes `stuck` answerable off-desk rather than merely visible.
- **A failed answer must be visible.** Off the tailnet, the worker replaces the notification with a failed one naming the ask and offering a retry that fires now, never later (M6).
- `POST_NOTIFICATIONS` is requested at pairing, since an unnotified Pocket is pointless. Channels split per type so Needs-you, done, brief and stuck mute independently, matching `familiar.notify.*` (WS37-25).

### 5.4 Widget and tile (M20)

A Glance widget in two sizes: a count-only tile, and a wider one with the oldest Needs-you item and its primary action. It refreshes on push and on a WorkManager floor, not on a timer. A `TileService` Quick Settings tile toggles Pause squad and reflects the pause the desktop set, since the pause lives in `squad_pauses` and persists.

### 5.5 Capture intake (M11)

`ACTION_SEND` and `ACTION_SEND_MULTIPLE` filters for text, URLs and images, plus a launcher shortcut straight to Capture. Dictation is the OS keyboard's, so there is no speech dependency to carry.

## 6. Risks

1. **The status cache is renderer-fed.** `spaces:set-status` is pushed from the renderer and cached in `src/main/kleron-tools/spaces.ts`; it is as fresh as the renderer's last push and empty with no window (macOS can outlive its window). Main stamps the snapshot and Pocket shows its age rather than lying. Squad state, jobs, board and wiki are unaffected — they are main's own.
2. **A second toolchain is the real cost of this decision.** Gradle, the Android SDK, a signing key, a release pipeline and a Kotlin codebase, none of which the repo has today, all maintained by one person. M17 and M19 bound it; nothing makes it free, and [[spec-hub]] H39 declined the same bargain for a different component. If it starts to drag, the honest fallback is fewer screens, not a web app bolted back on.
3. **Version skew between phone and desktop.** New with M17: the web app was always served by the desktop that answered it. M21's handshake makes skew loud instead of mysterious, but a refusal to talk after a Kleron update is a real failure mode, so the message must name both versions and which to update.
4. **UnifiedPush needs a distributor installed.** If the user has no ntfy app, there is no push and Pocket degrades to a thing you open. Pairing must check for a distributor and say so plainly, with the self-hosted-on-tailnet setup as the recommended path.
5. **The tailnet drops.** On Android, always-on VPN plus battery optimisation means off-tailnet is the normal case. Every screen needs an honest offline state, and M6 means a decision simply fails there.
6. **Scope creep back to chat.** Every missing thing will look like it wants a transcript. The non-goal is explicit (§9) and Open on desktop is the answer.
7. **Pocket outrunning the squad.** WS37 is at P2 and `merge` does not exist yet. Pocket's value is proportional to how much the squad runs unattended; it should not ship ahead of it.
8. **A control surface for agent work on a phone.** The controls are M5's bounded starts, the inherited Advanced-only default-off gating, tailnet-only reach, per-device scopes and revoke, the device lock (M23), and the audit log. A lost phone is a revoke, and the token is per device.

## 7. iOS, later

With a web app, iOS lost two affordances and kept the screens. With a native Android app it is a second app: SwiftUI, a second store relationship, and no UnifiedPush (APNs instead, which is an Apple-hosted dependency the Android path avoids). The API, the decision model and the screens all carry over unchanged — M19's fixtures would serve a third consumer — but the UI does not. That is the price of M17, and it is the right price while the owner has no iPhone. Worth revisiting only if an iPhone becomes the main device.

## 8. Inherited from spec-kleron-remote

**Carried forward:** D1 (Tailscale only, on corrected reasoning — M14), D2 (never behind Funnel), D3 (JSON over HTTPS plus SSE), D5 (reads from main's services), D7 (board writes through `KanbanService`), D8 (the `onBroadcast` tap), D11's device registry (hashed per-device tokens, scopes, last-seen, revoke), D12 (isolated `src/main/remote/`, off by default, Advanced), D13 (the open PM root), D14 (relabel Claude Remote Control). Its §4 security model and §5 settings keys and commands stand, and its §10 verification plan is extended in §11.

**Dropped:** §3.5's Chats, Chat, New chat and Wiki screens; D6's renderer intent bridge as the main path (it survives only for Capture's pin and draft, and for the permission registry's window-side half if M2-2 needs one); D9's simplified live stream rendering, which exists only to draw a transcript; D10's "send to a chat" and "start a chat" as the central verbs, replaced by M5; **D4** (the gateway served the app — there is no web app to serve, which is also what creates M21); the **cookie and Origin/CSRF half of D11**, replaced by M22's bearer token in the Keystore; and the PWA manifest, service worker and Web Push of §3.5 and §3.6, replaced by §5.

**Settings** keep the `remote.*` namespace from [[spec-kleron-remote]] §5 and follow whatever name wins (open question 1), with the keys, defaults, tiers and the `SettingsRemote.vue` tab as specified there, minus `remote.httpsPort`'s PWA rationale, plus `remote.push.endpoint` for M18.

## 9. Non-goals

- A transcript view, a chat list, or a composer not attached to a decision or a capture.
- **A webview-wrapped UI.** No Capacitor, TWA or Tauri mobile: a web app in a trenchcoat is the thing M17 chose against, and it would lose the widget, the tile and inline reply anyway.
- Terminals, file editing, git beyond the merge ask, settings changes, raising a permission mode, switching the open project.
- Starting a free-form agent turn from the phone (M5).
- A panel grid, Dockview, or any editor surface.
- A Kleron cloud service, a relay, or any team or multi-user feature (golden rule 3).
- An iOS app, Wear OS, Play Store distribution, and LAN transport with a pinned certificate. All are open, none is in these phases.

## 10. Phases and proposed cards

Each phase ends in a decision about the next one, as [[spec-kleron-remote]]'s R0 did.

| Card | Title | Depends | Summary |
|---|---|---|---|
| M0-1 | Actionable ntfy pings | — | Action buttons on the existing squad pings (`squadPings.ts`, `notifications/ntfy.ts`) plus a signed one-shot decision endpoint. Answer a `route`, `spend` or `stuck` ask from the ntfy Android app with no Kleron app at all. Not a throwaway: it stands up the same decision endpoint M2 uses and the same ntfy path M18 publishes through. |
| M1-1 | Spike: serve, push and the shade | — | [[spec-kleron-remote]] R0-1's `tailscale serve` flags, status JSON and Funnel detection; then UnifiedPush registration against self-hosted ntfy and `ntfy.sh`; how many notification actions and what `RemoteInput` gives on the target Android version; whether a dev-server port can ride the gateway or needs its own serve entry (M10); and the minSdk floor Glance and Material You imply. Findings land here before M1-3. |
| M1-2 | Gateway, pairing, SSE | M1-1 | [[spec-kleron-remote]] R0-2 to R0-4, with the shared pairing module ([[spec-kleron-capture]] C4), bearer tokens (M22) and the `protocol` handshake (M21). Reads: spaces, status with its freshness stamp, squad asks, jobs, summary, board, wiki. |
| M1-3 | Protocol fixtures | M1-2 | M19: the zod schemas in `src/shared/remote/`, the golden fixtures, and the vitest half of the contract test. |
| M1-4 | App skeleton and CI | M1-1 | The `pocket/` Gradle project, Compose shell and navigation, the Kotlin half of M19's contract test, the separate CI workflow, debug signing, and the release workflow that publishes an APK (M24). |
| M1-5 | Now and Spaces, read-only | M1-3, M1-4 | The Now stack, the Spaces list, the peek-as-screen, QR pairing, the Keystore token and the device lock (M22, M23). |
| M2-1 | Decide: the typed ask set | M1-5 | Every kind in §4.1 with inline actions through `actOnAsk`, idempotency and the answered-by line. |
| M2-2 | Main-side pending permissions | M1-2 | A registry of open permission requests in main so one can be answered by id through `respondToPermission`, with the renderer as a second reader rather than the owner. |
| M2-3 | Push and the shade | M1-1, M2-1 | M18's UnifiedPush registration and publish path, the notification channels, the three actions, `RemoteInput` inline reply, and the visible failure on an unreachable gateway. |
| M2-4 | The merge ask | — | M12 in the squad: the ask kind, the desktop Needs you row, and Pocket's card. Independent of the gateway, and useful on the desktop alone. |
| M3-1 | Familiars and jobs | M2-1 | Roster, Familiar screens, job lines as outcome cards, steer, per-Familiar and squad pause. |
| M3-2 | Board off-desk | M1-2 | Columns as a segmented control, the card sheet, Hand to a Familiar, Move, Merge. |
| M3-3 | Widget and tile | M2-3 | M20's Glance widget in two sizes and the Pause squad tile. |
| M3-4 | Dev-server preview | M1-1 | M10, on whatever the spike says about ports. |
| M4-1 | Capture | M1-2 | Share intents, dictation, camera, the three destinations, content fenced per C7. |
| M4-2 | Open on desktop | M1-2 | Hand a space, chat, card or PR to the desktop over the tailnet and focus it there. |

**Phase gates.** After **M0**: did you answer asks from your phone more than a handful of times? If not, stop — the premise is wrong and none of the Kotlin is worth writing. After **M1**: is the Now stack what you actually open, or do you want the thread? If you want the thread, this spec is wrong and [[spec-kleron-remote]]'s shape was right after all. After **M2**: does the shade loop replace opening the app? If it does, M3-3's widget matters more than the rest of M3.

## 11. Verification

**Kleron side (vitest, gateway free of electron imports):** pairing (single-use code, expiry, rate limit, a revoked token's SSE closes, `read` scope 403s on decide routes); bearer-token auth with no cookie path left; idempotency (the same key answers once, the second reports who and when); M6 (a decision with no route fails and is stored nowhere); the status snapshot's freshness stamp with no window; M21 (a request from an unsupported protocol version is refused with both versions named); serve-status fixtures from M1-1 for a free port, a taken port and Funnel on.

**Contract (both sides, M19):** every golden fixture parses in vitest and in the Kotlin tests, and a field added on one side without the other fails the build.

**Android side:** the ask-card controls per kind; the shade worker's success, already-answered and unreachable paths; the widget's push and WorkManager refresh; the tile reflecting a desktop-set pause.

**On real devices:** pair by QR, then answer a `route`, a `spend`, a `stuck` (by inline reply) and a `merge` from the app and from the shade, and see the desktop row resolve and the answered-by line name the device; hand an Agent To Do card to a Familiar and watch the job start under the squad's caps; open a dev server on the phone; share a screenshot from another Android app into Capture and find the card; drop the tailnet mid-answer and see it fail visibly; turn `remote.enabled` off and see the gateway stop and Kleron's serve entry go; turn Funnel on for the port and see the gateway refuse with a reason; check the Remote tab is hidden in Lite and Nimble.

## 12. Open questions

1. **The name.** *Pocket* is a working title that fits the house register of plain nouns (Hub, Spaces, Capture, Familiars) and signals that it is not a clone. Alternatives: keep **Remote** (but it then shares a word with Claude Remote Control, which D14 is already untangling), or **Companion**. Owner's call, and it decides the settings namespace and the app's label.
2. **Does `merge` (M12) land independently?** It looks valuable on the desktop on its own, and M2-4 is written so it can go first. Recommend yes.
3. **Distribution.** M24 proposes a signed APK on GitHub Releases with an in-app update check. F-Droid or Play only matter if it leaves your own phones; Obtainium makes the APK path pleasant enough that it may never need to.
4. **Suspend and Close from the phone.** Suspend seems safe; Close drops a space to Inactive and is harder to undo on a small screen. Proposed: Suspend only.
5. **Dev-server preview routing.** Whether a dev server rides the gateway origin on a path or needs its own `tailscale serve` entry. M1-1 answers it; M10's value depends on the answer being the first.
6. **Is the one-shot Hub question (M13) enough?** It may want saved answers, or the small PM writes H32 allows. Proposed: ship read-only one-shot, and if it is wanted more, make the answer card better before making it a thread.
7. **minSdk and the device floor.** M1-1 reports it. Glance, Material You and modern notification behaviour all push it up, and there is no reason to support a phone you do not own.
8. **Pocket in a Detached Space** ([[spec-hub]] H10, H38–H48). A space on an SSH host reports through the same `SpaceHost`, so Pocket should need nothing — but it is unverified, and the dev-server tunnel (H45) interacts with M10.
9. **Does the LAN transport ever get built?** §1.3 removed the reason it was impossible. It would let Pocket work on a phone with no Tailscale, at the cost of a pinned certificate and a second trust path. Not now; worth knowing it is available.

## Related

[[spec-kleron-remote]] (transport, inherited; its product layer and web-app decisions are superseded) · [[spec-hub]] (Hub, Spaces, the strip, the peek, Needs you; H39 on the second-toolchain bargain) · [[spec-familiar-squad]] (Familiars, asks, jobs, the brief, Discord as the precedent) · [[spec-notifications]] (the notification layer, ntfy, N7 push privacy) · [[spec-kleron-capture]] (capture intake, the shared pairing module, content fencing) · [[spec-experience-modes]] (tier governance) · [[spec-spec-to-ship]] (the board Pocket reads)
