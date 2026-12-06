---
title: 'Spec: Kleron Pocket (the phone surface for Hub, Spaces and Familiars)'
created: '2026-12-06T00:00:00.000Z'
updated: '2026-12-06T00:00:00.000Z'
---
# Spec: Kleron Pocket (the phone surface for Hub, Spaces and Familiars)

**Status:** exploration draft, 2026-12-06. Nothing is cut; every decision below is marked *proposed* and waits on the owner. Android first (the owner has no iPhone); §7 records what iOS loses so the choice is deliberate.
**Supersedes:** the product layer of [[spec-kleron-remote]] (its §3.5 screens, D6 and D9/D10). Its transport layer carries forward (§8).

## 1. Premise

A phone is not a small desktop. It is a device you glance at in a queue, and it has exactly three things to offer Kleron that the desktop does not: it is with you, it can interrupt you, and it has a camera and a microphone.

So Pocket is not Kleron streamed to a phone. **Pocket is the Hub with the grid taken out.** The Hub already does the distilling: a Spaces rail of live status, a Needs-you inbox, a Squad box. Take away the panel grid — which a phone cannot hold and should not pretend to — and what is left is already phone-shaped. What remains are three verbs, and the surface has no fourth:

| Verb | What it is | Why a phone |
|---|---|---|
| **Decide** | A closed set of typed decisions, one tap each | They are bounded, they block work, and they are what you are away from |
| **Watch** | Spaces, Familiars and jobs as status and outcomes | A glance, not a read-through |
| **Capture** | A thought, a photo, a voice note, a shared link | The phone is the best capture device you own |

**There is no transcript view, ever.** A chat's job on a phone is to produce a decision or an outcome; both are cards. Text input exists only attached to one of them: a hint on a stuck job, a reply to an ask, a steer, a capture. The escape hatch for anything that genuinely needs a thread is **Open on desktop** (M4 can hand the space and chat id to the desktop over the tailnet).

### 1.1 This shape already ships

The strongest argument for it is that Kleron is already doing it, in the wrong place. The squad's asks are a closed, typed union with a fixed action set per kind (`src/shared/familiar/squad.ts`), rendered as buttons by the Discord adapter (`src/main/familiar/squad/squadConnector.ts`, [[spec-familiar-squad]] U30/U31, WS37-21): route picks one of two avatars, `post` offers Send/Edit/Dismiss, `spend` offers Allow once/Wait, `delete` offers Delete/Keep, `stuck` offers Move to To Do. Answering from your own account counts as you, so R14 is satisfied.

Discord is a chat app being used as a form. Pocket is that same contract with a surface built for it, on a device you own, over your own tailnet.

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

Two new pieces, not a parallel state machine: a main-side registry of pending permission requests so one can be answered by id, and a freshness stamp on the status cache. Everything else is a second reader of the seam Familiar and the Hub tools already built (`toolRoot`, `kanbanFor`, `wikiFor`, `setSpaceStatusReports`), which is golden rule 1 working as intended.

## 2. Proposed decisions

| # | Decision |
|---|---|
| M1 | **Pocket is Decide, Watch and Capture. No transcript view.** Not a reduced chat client and not a panel grid. A thread is reachable only as Open on desktop. |
| M2 | **The Hub minus the grid is the information architecture.** Five screens: **Now**, **Spaces**, **Familiars**, **Board**, **Capture**. Now is home. |
| M3 | **A space's screen is its peek, promoted.** [[spec-hub]] H7's peek body (agents and current step, pending approval, dev servers, board counts) was already designed as the compact read of a space. On a phone it is the whole screen. Tapping a space never opens a chat. |
| M4 | **Every decision is a purpose-built control for its kind,** never a message bubble with buttons under it. The kinds are the existing union (§4.1); a kind Pocket cannot answer says so and offers Open on desktop. |
| M5 | **Pocket may start work only in bounded forms:** hand a card to a Familiar, retry a stuck job with a hint, capture into Agent To Do, send a steer to a running job. It may **not** start a free-form agent turn with an arbitrary prompt in a space. Bounded starts inherit the squad's caps, worktrees, hooks and hard lines; a free-form start inherits nothing and is where the risk lives. |
| M6 | **Decisions are never queued offline.** A decision that cannot reach the gateway fails loudly and is not replayed later. A stale Allow landing an hour after you tapped it is worse than no answer. Asks carry their age on the card, and an expired one is shown as expired. |
| M7 | **Reads are cached, decisions are not.** The service worker caches the app shell and the last Now snapshot, shown marked as stale with its age. It never caches an ask's payload beyond that snapshot and never holds a pending write. |
| M8 | **Every decision carries the ask id and an idempotency key.** Answering twice (from the shade and from the app) is a no-op, and the second answer reports who answered and when, as the Discord adapter already does ("Sent by @you from Discord, 14:02"). |
| M9 | **Android gets the Decide-from-the-shade loop.** Web Push notification `actions` answer an ask without opening the app (§5.2). This is the reason to do Android first, and it is only possible because the actions are a closed typed set (M4). |
| M10 | **The phone is a real device for Preview.** A space's screen lists its dev servers and opens one in the phone's browser over the tailnet, so you check your app on actual phone hardware from the space it belongs to. No chat involved; it is the clearest thing a phone can do that a desktop cannot. |
| M11 | **Capture is the phone's own verb, not a port.** Text, dictation, camera and the Android **share target** so any app can send into Kleron. Destinations: a card in Agent To Do (routed like any card), a draft pinned to a space, or a hand-off to a Familiar. Per [[spec-kleron-capture]] C7 the attached content is fenced as data; the typed prompt counts as owner text because you wrote it on your own device. |
| M12 | **`merge` becomes a real squad ask kind,** and Pocket is why. [[spec-familiar-squad]] §8 as-built records that a merge ask with a Merge button is still an open decision. A merge is one bounded choice with a title, a diffstat, a CI result and a link: the best card on the phone, and the thing most worth doing from a queue. It lands in desktop Needs you too (open question 2). |
| M13 | **The Hub chat is exposed as a one-shot question, not a thread.** You ask ("what is blocking kleron-site?"), you get an answer card. It uses the Hub's read tools and the `space` argument ([[spec-hub]] H30), makes no PM writes from the phone, and keeps no history. If one-shot proves too thin, the answer is a better card, not a transcript (open question 6). |
| M14 | **Transport is inherited, not redesigned.** [[spec-kleron-remote]] D1–D5, D7, D8, D11–D14 carry forward unchanged: Tailscale only, never behind Funnel, JSON over HTTPS with SSE, the gateway serves the app, reads straight from main's services, the `onBroadcast` tap, QR pairing with hashed per-device tokens and revoke, the open PM root, and relabelling the existing feature Claude Remote Control. |
| M15 | **Isolation and gating are inherited too:** a self-contained `src/main/remote/` that nothing in core imports, off by default, `tier: { min: 'advanced' }`, and the pairing and token module shared with Capture per [[spec-kleron-capture]] C4. |
| M16 | **Pocket is Vue 3 with `@nuxt/ui` and Tailwind**, its own Vite build, importing only `src/shared/`. Golden rule 2 holds: the ask cards, meters, sheets and segmented controls are Nuxt UI primitives with the `ui` prop and slots, not hand-rolled mobile CSS. |

## 3. Screens

### 3.1 Now (home)

One ranked stack, in three bands. No tabs, no inbox-versus-feed split.

1. **Needs you**, in the desktop's order ([[spec-familiar-squad]] U2): a collapsible group per Familiar in strip order, then the app's routing asks, then your own chats' prompts; oldest first within each. Each row is its kind's control (§4.1), answerable in place.
2. **In flight**: jobs running, with elapsed time and current step; spaces with a turn running; what is parked and why (pause, quota reserve, spent allowance), carrying the Squad box's one-reason-at-a-time banner (U18).
3. **Since you looked**: PRs opened, cards landed, jobs stuck, today's brief. One line each with a link, which is already exactly what the brief's `## Overnight` section produces (U35) — so Pocket renders the brief rather than inventing a second digest.

Below the stack: the Squad box's meters (allowance, quota) and **Pause squad**, and the one-shot Hub question (M13).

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

One compose surface: text, the OS keyboard's dictation, camera or gallery, and whatever arrived through the share target. Destination is picked on the phone, because you are holding it: a card in Agent To Do, a draft pinned to a space's chat, or a hand-off to a Familiar. Reuses `ContextCard` types with no new kind ([[spec-kleron-capture]] C8).

## 4. The decision model

### 4.1 Kinds and controls

| Kind | Source | Control on the phone |
|---|---|---|
| `route` | `SquadRouting`, Jev below `routingConfidence` | The two offered Familiars as avatar buttons; the answer feeds routing memory (U29) |
| `post` | job wants to post as you | The draft, with Send, Edit then send, Dismiss |
| `delete` | job wants to delete outside its worktree | What and where, with Delete, Keep |
| `spend` | past the shared allowance | Why and the amount, with Allow once, Wait, Raise |
| `stuck` | three failed tries, or you stopped it | The reason, with Give a hint and retry, Move to To Do, Got it |
| `handoff` | depth-of-one hand-off (R33) | The card it wants to file, with File it, Dismiss |
| `memory` | an "about you" write | The entry, with Keep it, Forget it |
| `permission` | a chat's tool call | Tool and target, with Allow, Deny (M2-2) |
| `merge` | *new* (M12) | Title, diffstat, CI result, with Merge, Open PR, Not yet |
| `ask_user`, plan review | `kleron_ask_user`, `ExitPlanMode` | **Not answerable.** The question, and Open on desktop — these need the thread's context, as H36 already rules |

`SquadAskView` is already render-ready (`id`, `ask`, `familiar`, `spaceId`, `label`, `job`, `options`, `error`, `createdAt`). Pocket adds no view model of its own.

### 4.2 Answering

A decision is `POST /api/asks/:id/answer` with the chosen action, an idempotency key, and the snapshot version the card was drawn from. Main runs the same `actOnAsk` / `routing.answer` / `moveStuckToTodo` the desktop and Discord call. A stale version answers anyway if the ask is still open, and reports it if not (M8). Take over, Edit and Raise allowance that need the desktop are shown disabled with the reason, as WS37-21 already does for Discord.

## 5. Android

### 5.1 Installed PWA over the tailnet

The gateway's `https://<host>.<tailnet>.ts.net` origin is a secure context, so the service worker and push both work with no third-party host and no Kleron service. Tailscale's Android client is the only prerequisite.

### 5.2 The shade loop (M9)

Web Push with VAPID, sent by the desktop itself; the private key lives in `SecretsService`. Payloads stay content-free per [[spec-notifications]] N7: a type line, the Familiar and the space, never the job title, the ask's text, file names or a diff. The phone fetches details over the tailnet when it opens.

What Android adds over a push that merely opens the app:

- **`actions` on the notification** — Allow/Deny, Send/Dismiss, Merge/Not yet, answered from the shade by the service worker POSTing to the gateway. Chrome limits how many buttons it shows, so the spike (M1-1) fixes the number before the cards are designed, and every kind keeps one safe default plus Open.
- **Badging API** for the Needs-you count on the launcher icon, from the same snapshot the strip's tiles use.
- **App shortcuts** in the manifest: Needs you, Capture, Spaces.
- **Share target** for Capture (M11).

A shade answer that cannot reach the gateway must fail visibly: the service worker replaces the notification with a failed one naming the ask, per M6. It never retries later.

### 5.3 Not now

A Trusted Web Activity or thin native shell would buy home-screen widgets, a foreground service and Play distribution. None of that is needed to test the premise, and all of it is a second build to keep. Revisit only if the shade loop proves it earns a widget.

## 6. Risks

1. **The status cache is renderer-fed.** `spaces:set-status` is pushed from the renderer and cached in `src/main/kleron-tools/spaces.ts`; it is as fresh as the renderer's last push and empty with no window (macOS can outlive its window). Main stamps the snapshot and Pocket shows its age rather than lying. Squad state, jobs, board and wiki are unaffected — they are main's own.
2. **Notification actions are a platform budget, not a design space.** Button count, text length and behaviour when the app is killed all differ by Chrome version. Verified in the spike before any card depends on it.
3. **The tailnet drops.** On Android, always-on VPN plus battery optimisation means off-tailnet is the normal case. Every screen needs an honest offline state, and M6 means a decision simply fails there.
4. **Scope creep back to chat.** Every missing thing will look like it wants a transcript. The non-goal is explicit (§9) and Open on desktop is the answer.
5. **Pocket outrunning the squad.** WS37 is at P2 and `merge` does not exist yet. Pocket's value is proportional to how much the squad runs unattended; it should not ship ahead of it.
6. **A control surface for agent work on a phone.** The controls are M5's bounded starts, the inherited Advanced-only default-off gating, tailnet-only reach, per-device scopes and revoke, and the audit log. A lost phone is a revoke, and the token is per device.

## 7. What iOS loses later

Recorded so Android-first is a decision, not an accident. On iOS a PWA gets push only when installed to the home screen (16.4+), has **no notification action buttons** and **no share target**. So Decide-from-the-shade degrades to tap-to-open, and Capture loses its best entry. The screens and the API are unchanged; two affordances go. If iOS becomes the main device, that is the argument for a native shell — not for a different product.

## 8. Inherited from spec-kleron-remote

**Carried forward:** D1 (Tailscale only), D2 (never behind Funnel), D3 (JSON over HTTPS plus SSE), D4 (the gateway serves the app), D5 (reads from main's services), D7 (board writes through `KanbanService`), D8 (the `onBroadcast` tap), D11 (QR pairing, per-device hashed tokens, scopes, revoke), D12 (isolated `src/main/remote/`, off by default, Advanced), D13 (the open PM root), D14 (relabel Claude Remote Control). Its §4 security model, §5 settings keys and commands, and §10 verification plan stand.

**Dropped:** §3.5's Chats, Chat, New chat and Wiki screens; D6's renderer intent bridge as the main path (it survives only for Capture's pin and draft, and for the permission registry's window-side half if M2-2 needs one); D9's simplified live stream rendering, which exists only to draw a transcript; D10's "send to a chat" and "start a chat" as the central verbs, replaced by M5.

**Settings** keep the `remote.*` namespace from [[spec-kleron-remote]] §5 and follow whatever name wins (open question 1), with the keys, defaults, tiers and the `SettingsRemote.vue` tab as specified there, plus `remote.push.*` for M2 and `remote.capture.*` if Capture's share target needs its own switch.

## 9. Non-goals

- A transcript view, a chat list, or a composer not attached to a decision or a capture.
- Terminals, file editing, git beyond the merge ask, settings changes, raising a permission mode, switching the open project.
- Starting a free-form agent turn from the phone (M5).
- A panel grid, Dockview, or any editor surface.
- A Kleron cloud service, a relay, or any team or multi-user feature (golden rule 3).
- An app-store build, a native shell, or widgets, for now (§5.3).

## 10. Phases and proposed cards

Each phase ends in a decision about the next one, as [[spec-kleron-remote]]'s R0 did.

| Card | Title | Depends | Summary |
|---|---|---|---|
| M0-1 | Actionable ntfy pings | — | Action buttons on the existing squad pings (`squadPings.ts`, `notifications/ntfy.ts`) plus a signed one-shot decision endpoint. Answer a `route`, `spend` or `stuck` ask from your phone with no app at all. |
| M1-1 | Spike: Tailscale serve, push and notification actions | — | [[spec-kleron-remote]] R0-1's serve and Funnel checks, plus how many notification `actions` Chrome on Android shows, how they behave with the app killed, and whether a dev-server port can ride the gateway or needs its own serve entry (M10). Findings land in this spec before M1-2. |
| M1-2 | Gateway, pairing, SSE | M1-1 | [[spec-kleron-remote]] R0-2 to R0-4, with the shared pairing module ([[spec-kleron-capture]] C4). Reads: spaces, status with its freshness stamp, squad asks, jobs, summary, board, wiki. |
| M1-3 | Now and Spaces, read-only | M1-2 | The `src/remote/` build, the Now stack, the Spaces list and the peek-as-screen. Install manifest, app shortcuts, badging. |
| M2-1 | Decide: the typed ask set | M1-3 | Every kind in §4.1 with inline actions through `actOnAsk`, idempotency and the answered-by line. |
| M2-2 | Main-side pending permissions | M1-2 | A registry of open permission requests in main so one can be answered by id through `respondToPermission`, with the renderer as a second reader rather than the owner. |
| M2-3 | Web Push and the shade loop | M1-1, M2-1 | VAPID in `SecretsService`, content-free payloads, notification actions, visible failure on an unreachable gateway. |
| M2-4 | The merge ask | — | M12 in the squad: the ask kind, desktop Needs you row, and Pocket's card. Independent of the gateway. |
| M3-1 | Familiars and jobs | M2-1 | Roster, Familiar screens, job lines as outcome cards, steer, per-Familiar and squad pause. |
| M3-2 | Board off-desk | M1-2 | Columns as a segmented control, the card sheet, Hand to a Familiar, Move, Merge. |
| M3-3 | Dev-server preview | M1-1 | M10, on whatever the spike says about ports. |
| M4-1 | Capture | M1-2 | Share target, dictation, camera, the three destinations, content fenced per C7. |
| M4-2 | Open on desktop | M1-2 | Hand a space, chat, card or PR to the desktop over the tailnet and focus it there. |

**Phase gates.** After **M0**: did you answer asks from your phone more than a handful of times? If not, stop — the premise is wrong and nothing else is worth building. After **M1**: is the Now stack what you actually open, or do you want the thread? If you want the thread, this spec is wrong and [[spec-kleron-remote]]'s shape was right after all. After **M2**: does the shade loop replace opening the app?

## 11. Verification

**Unit (vitest, no electron imports in the gateway):** pairing (single-use code, expiry, rate limit, revoked token's SSE closes, `read` scope 403s on decide routes, Origin mismatch rejected); idempotency (the same key answers once, the second reports who and when); M6 (a decision with no route fails and is not stored); the status snapshot's freshness stamp with no window; serve-status fixtures from M1-1 for a free port, a taken port and Funnel on.

**In the running app:** pair an Android phone on the tailnet, then answer a `route`, a `spend`, a `stuck` and a `merge` ask from the phone and from the shade, and see the desktop row resolve and the answered-by line name the device; hand an Agent To Do card to a Familiar and watch the job start under the squad's caps; retry a stuck job with a hint; open a dev server on the phone; share a screenshot from another Android app into Capture and find the card; turn `remote.enabled` off and see the gateway stop and Kleron's serve entry go; turn Funnel on for the port and see the gateway refuse with a reason; drop the tailnet mid-answer and see it fail visibly; check the Remote tab is hidden in Lite and Nimble.

## 12. Open questions

1. **The name.** *Pocket* is a working title that fits the house register of plain nouns (Hub, Spaces, Capture, Familiars) and signals that it is not a clone. Alternatives: keep **Remote** (but it then shares a word with Claude Remote Control, which D14 is already untangling), or **Companion**. Owner's call, and it decides the settings namespace.
2. **Does `merge` (M12) land independently?** It looks valuable on the desktop on its own, and M2-4 is written so it can go first. Recommend yes.
3. **Is M0 worth it?** ntfy action buttons test the premise for about one card's work, with no app, no service worker and no push keys. Recommend yes; the risk is that it is good enough to stall the rest.
4. **Suspend and Close from the phone.** Suspend seems safe; Close drops a space to Inactive and is harder to undo on a small screen. Proposed: Suspend only.
5. **Dev-server preview routing.** Whether a dev server rides the gateway origin on a path or needs its own `tailscale serve` entry. M1-1 answers it; M10's value depends on the answer being the first.
6. **Is the one-shot Hub question (M13) enough?** It may want saved answers, or the ability to make the small PM writes H32 allows. Proposed: ship read-only one-shot, and if it is wanted more, make the answer card better before making it a thread.
7. **Pocket in a Detached Space** ([[spec-hub]] H10, H38–H48). A space on an SSH host reports through the same `SpaceHost`, so Pocket should need nothing — but it is unverified, and the dev-server tunnel (H45) interacts with M10.

## Related

[[spec-kleron-remote]] (transport, inherited; its product layer is superseded) · [[spec-hub]] (Hub, Spaces, the strip, the peek, Needs you) · [[spec-familiar-squad]] (Familiars, asks, jobs, the brief, Discord as the precedent) · [[spec-notifications]] (the notification layer, ntfy, N7 push privacy) · [[spec-kleron-capture]] (capture intake, the shared pairing module, content fencing) · [[spec-experience-modes]] (tier governance) · [[spec-spec-to-ship]] (the board Pocket reads)
