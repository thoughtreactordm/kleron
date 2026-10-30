---
title: 'Spec: Familiar sidekick (requests, directives, rich results)'
created: '2026-10-29T20:56:10.948Z'
updated: '2026-10-30T17:30:00.000Z'
---
# Spec: Familiar sidekick (requests, directives, rich results)

Workstream: **WS31 Familiar**. Phase **P2.7 Sidekick** (label `p2.7`), after P2.6. Followed by P2.8 polish (WS31-63..72) and P3 ([[spec-familiar-p3]]).
Status: **reviewed 2026-10-30; this is Familiar's product direction.** Designed 2026-10-29 in a Q&A; cards WS31-52..61 are done and WS31-62 (acceptance) is open. Open questions 3, 4 and 6 were answered at the 2026-10-30 review (§7).

This spec changes parts of [[spec-familiar]] (§7 Mandates) and [[spec-familiar-summary]] (§4.3 Summary feed, §4.5 Tell Familiar…). Where they disagree, this spec wins; [[spec-familiar]] was amended to match on 2026-10-30. [[spec-familiar-chains]] is unchanged apart from the directive reference in §4.3.

## 1. Why

Familiar started as a steward. It works mandates, writes a brief, does upkeep and asks for approval before anything outward. In use, the owner wants something broader: **a sidekick that can do almost anything the owner can do in Kleron, working out of sight and reporting through the feed.** That covers one-off tasks, research that reports back, starting a plan, cutting cards, and orchestrating delegates to do any of these.

The pressure behind it is noise. Chats scroll by all day with output the owner never reads. Chats stay the place for deep back-and-forth work. Everything else should come back as a **readable result**, with the transcript one click away and never in the way.

Four things in the current design block this:

1. **The feed looks like a chat, but you can't talk back.** Every Tell is its own one-shot supervisor run. A follow-up can't continue it (`RunEngine.resume` refuses: "A Tell Familiar… turn is not resumed. Tell Familiar again instead.", `src/main/familiar/RunEngine.ts:2764`).
2. **A Tell can't start new work.** Supervisor tools steer and control existing runs. None of them starts one.
3. **Mandates are too strict.** A project has at most one active mandate (`assertNoOtherActive`, `src/main/familiar/mandates.ts:208`), because runs look up their mandate by project root (`RunEngine.mandateFor`, `src/main/familiar/RunEngine.ts:5599`). A mandate bundles the project's spending ceiling with *one* scope directive. So "research", "card triage" and "work WS31" can't all be live at once.
4. **Results are text only.** A card update carries `headline`, `body`, `next` and `actions` (`FamiliarCardUpdate`, `src/shared/familiar/types.ts`). There is nowhere to put an artifact, image, link or cut card. The agent's closing answer is also clipped to `SAID_MAX = 2_000` chars (`RunEngine.ts:529`).

## 2. What exists today

- **Feed** (`src/renderer/src/components/panels/familiar/FamiliarInbox.vue`): a chronological `thread` of day separators, "you" rows and card rows, oldest first. Unread state is tracked with an IntersectionObserver over `[data-unread]`. Agent text renders through `renderMarkdownPlain` (`src/renderer/src/utils/markdown.ts`).
- **Tell bar** (`FamiliarTellBar.vue`): a `UChatPrompt` with `@` scope for a run, chain or mandate, sent as `tell({ text, scope })`. It has no attachments and no pins.
- **Tell flow**: `FAMILIAR_IPC.supervise` → `RunEngine.supervise` creates a `trigger: 'steer'` run with `recovery.supervise = { text, scope }` and a `steer` card. `settleSupervisor` posts the answer (`a.said`) as a `supervisor`-authored update. Supervisor turns use the `supervisor` tool profile (`src/main/kleron-tools/gate.ts`). Since `10771c20` they also get the project tools: kanban, wiki, workstreams, `kleron_create_artifact`, `kleron_screenshot_artifact`, `kleron_chat_search`. `kleron_delegate*` is gated only by `agents.delegator.enabled` (`gateDelegator`), so Familiar sessions already have it.
- **Run triggers** (`RunTrigger`): `goal | schedule | repo-event | ticket-event | resume | steer`. A `goal` run with `goalRef: null` is possible but nothing creates one from a Tell.
- **Cards** (`familiar_cards`, `sql/011_familiar_cards.sql`): `kind` is `run | action | digest | steer | proposal | chain`. Updates are a JSON array, newest last. The author is `agent | host | supervisor`.
- **Steering**: `RunEngine.steer` delivers to live, queued or stopped runs. `FAMILIAR_VERIFIED_BRANDS` is `['claude']`.
- **Pins** (`src/renderer/src/stores/contextCards.ts`): ten card types (file, code-selection, terminal-output, element-selection, insight, git-diff, kanban-card, widget-output, image, pasted-text). The store reads `useChatStore().pinnedCardsFor(convId)`, so pin trays live on chat's in-memory `ConversationState`. `serialize()` → `formatCard()` builds the prompt text in the renderer. Images go as native blocks (Claude stream sessions with vision) or as a temp file path (`attachments:writeImage`) for every other brand.
- **Rich rendering in chat** (`MessageParts.vue`): `ChatArtifactCard` (needs `artifactId`, `artifactType`, `title`, `version`), image `<figure>`, diff, plan and round cards. There are no link previews and no video embeds. The only `<video>` is `MediaPanel.vue` for local files.
- **Jev** (`src/main/services/decision/DecisionService.ts`): `decide({ state, questions })` with `choice`, `score` and `noul` questions, cloud-only transports, a circuit breaker, and `DecisionUnavailableError` when nothing answers. Its only consumer is the delegate router's profile call (`src/main/services/delegate/router/profileQuestions.ts`), which falls back to a heuristic. Live latency is bimodal: about 250 ms, or 6–18 s ([[jev-decision-model-integration]]).

## 3. Decisions

| # | Decision |
|---|---|
| SK1 | **Familiar is the sidekick.** It takes one-off tasks, research, plans, card cutting and delegate orchestration, started by the owner, by a UI action, by a chat, or (later) by a schedule. Chats stay the place for deep back-and-forth. Outward actions keep D13's one-shot grants. Familiar acts freely only on local work. |
| SK2 | **One building block: the request.** Every entry point creates a *request*, which is a thread on one feed card. A request can start zero or more runs. |
| SK3 | **The feed is a chat at the top level, and email-style inside each request.** The fluid bubbles, avatars and day separators stay. Each request is one bubble that grows in place. It shows the avatar's state, the latest headline, an attachment strip and a reply count. Expanding it shows the thread (ask, updates, replies) in the same bubble style. Transcripts stay behind Details. |
| SK4 | **Requests can be continued.** A reply on a request continues the same supervisor session. **Continue in chat** escalates a request to a full chat. |
| SK5 | **Mandates split in two.** *Project access* (one per project, approved): the ceiling, meaning spend, outward tiers, default agent and routing profile, checks, channels. *Directives* (many per project, all live at once): scope, meaning name, purpose, body, match rules, plus optional tighter tiers, agent or routing override, sub-budget and schedule. Every run carries an explicit `directiveId`. |
| SK6 | **Directives can only narrow.** A directive's tiers and budget can't exceed its project access. A directive that only narrows is live immediately. A directive that spends unasked (a schedule) or swaps the agent needs approval. This is the same rule as summary S11: tightening applies at once, loosening becomes a proposal. |
| SK7 | **Filing order:** an explicit choice (UI action, `@directive`, chain ownership), then the **supervisor** when a supervisor turn is running, then local **match rules**, then **Jev**, then the **default Sidekick** directive. Every request shows a filing badge (how it was filed, with confidence), and can be re-filed while queued. |
| SK8 | **Delegate quality is controlled by floors, not by trusting the caller.** A directive's routing profile can set a tier floor. Delegates are **read-only unless the call asks for `needs: ['write']`** (WS23-13). The supervisor prompt tells it to sanity-check delegate results before reporting them. |
| SK9 | **Results carry attachments**: artifacts, images, links, files, cards, docs and videos. The host collects them from run events, and the agent can add them through `kleron_familiar_report`. Generative media stays **cut** (spec-artifacts §9). This covers media Familiar *finds or captures*. |
| SK10 | **Pins reuse chat's context cards.** Pin trays move into `contextCards` keyed by a string *tray key* (chat uses its conversation id, Familiar uses `familiar:<requestId>` or `familiar:new`). No second pin system. |
| SK11 | **Long answers become artifacts.** An answer over `SAID_MAX` is written as a markdown artifact and attached. The card body carries the summary. |

## 4. Design

### 4.1 Requests and threads (SK2–SK4)

A request is a feed card of the new kind `request`. It takes over from `steer` for owner asks. Steering an existing run still posts a `steer` card under that run. The thread is the card's `updates` array. Owner replies become updates with a new author, `owner`.

- **Opening a request.** The Tell bar, a UI action, a chat hand-off or a schedule creates the card and its first supervisor turn. A request records its `source` (`tell | ui | chat | schedule`), the pins snapshot, and its filing (§4.4).
- **Replies.** The supervisor run stores its executor session id. A reply resumes that session with the reply as the next user turn. This lifts the refusal at `RunEngine.ts:2764` for supervisor runs that belong to a request. Like steering, this is Claude-only until other brands are verified (`FAMILIAR_VERIFIED_BRANDS`).
- **Runs under a request.** Any run the request starts (§4.5) gets `request_id` and nests under the request card the way approvals nest under run cards (S5).
- **Continue in chat.** Today `continueInChat` forks a chat seeded with a run's diff. Extend it to seed with the request thread plus its attachments.
- **Layout.** Collapsed: avatar, state, headline, attachment strip, reply count, unread dot. Expanded: the thread inline, with Details for the timeline. At wide widths the thread may open in a reading pane instead (open question 1). Build it from Nuxt UI primitives and the existing `FamiliarMessage`/`FamiliarFeedCard`, with no left accent stripes.

### 4.2 Entry points

| Entry | Mechanism |
|---|---|
| Tell bar | As today, plus a pin strip (`ContextCardStrip` keyed to the request tray) and an **Ask / Run** toggle (§4.5). `@` scope now also offers directives. |
| UI actions | **Hand to Familiar…** on the kanban card context menu, file tree, editor selection and chat messages, plus a drop target on the Familiar avatar. The payload is the existing `CONTEXT_CARD_MIME` context card, so anything you can pin can be handed off. The action opens a small composer prefilled with the pin. Sending creates a request. |
| Chats | MCP tools for chat agents (§4.8). |
| Schedules | Later. A directive's schedule jobs create requests (`source: 'schedule'`) rather than bare runs, so they report the same way. |

### 4.3 Project access and directives (SK5, SK6)

```
Project access (one per project root, or the personal one)
  ├─ ceiling: allowance, outward tiers, default agent, routing profile, checks, channels, humanLabels
  └─ Directives (many, all live)
       ├─ Sidekick (default, seeded, cannot be deleted)
       ├─ Research    (purpose, body, match: source=tell|chat, routing floor: standard)
       ├─ Card triage (match: labels=triage, tiers tightened to read + kanban)
       └─ WS31 owner  (chain ownership points here)
```

- **Engine.** `mandateFor(projectRoot)` becomes `accessFor(projectRoot)` plus a directive passed in explicitly. `submitGoal`, `assign`, `supervise` and chain episodes all take a `directiveId`. The prompt includes only that directive's body (`buildRunPrompt`, `buildSupervisorPrompt`).
- **Budget.** The ledger charges the project access. A directive with a sub-budget is charged too and stops at whichever cap it reaches first.
- **Chains.** `ownerships.mandate_id` points at the project access, and a new `directive_id` names the directive the chain works under.
- **Brief, uptime and snapshot.** These count and list project access entries plus their live directives.
- **Migration.** Each existing project mandate becomes a project access entry (approval, allowance, tiers, agent, profile, checks, channels) plus one directive (name, body, schedule). The migrated directive is the default unless the project has none, in which case Sidekick is seeded. The personal mandate becomes the personal project access with a Sidekick directive.
- **UI.** `FamiliarMandateForm.vue` splits in two. The ceiling fields move to a Project access form beside `FamiliarPolicy`. The directive form is small: name, one-line purpose, body, match rules, overrides, schedule. The UI keeps the word **Mandates** for directives (open question 6).

### 4.4 Filing a request (SK7)

1. **Explicit.** A UI action that names a directive, `@directive` in the Tell bar, a chain's ownership, or a schedule job's own directive.
2. **Supervisor.** When a request opens a supervisor turn (any Tell bar request), the supervisor files it. Its snapshot lists the live directives with their purposes, and the tool that starts runs (§4.5) takes a `directiveId`. A strong model reading the request is a better judge than a classifier.
3. **Match rules.** These run in code: labels, workstream, source. If exactly one directive matches, use it. Like the router's short-circuit, Jev is not called.
4. **Jev.** One `choice` question whose options are the live directives, with each directive's purpose as its criterion. The state is the request text plus pin *titles and types*, never their contents (the router's privacy rule). Familiar runs in the background, so this call passes a longer `timeoutMs` than the router's 1500 ms (default 8000 ms, setting `familiar.filing.timeoutMs`, `tier: 'ungated' // sub-setting of familiar.enabled`).
5. **Default.** If Jev is unavailable, below the confidence threshold (default 0.6), or fails, the request goes to Sidekick.

**Filing badge.** It shows the directive, how it was filed (`explicit | supervisor | rule | jev | default`), plus Jev's confidence and transport. It is a `UBadge` + `UPopover`, the same pattern as `DelegateRouteBadge.vue`. **Re-file** is offered while the request has no started run. Corrections are logged (`filing_log`: request, from, to, by) to tune purposes later. No learning is built.

**Untrusted sources.** A card body or an agent's hand-off can try to steer filing. A misfile can't gain permissions, because every directive sits under the project ceiling (SK6). On top of that, requests whose source is `chat` or `ui` with untrusted content can only be auto-filed into directives whose tiers are no broader than Sidekick's (open question 4). *Amended 2026-10-30 (WS31-66):* only `chat` (a chat agent's hand-off) and, from P3, `event` are untrusted for filing. Requests you start (`tell`, `ui`, with or without pins) file freely. Pinned content is still fenced as data.

### 4.5 Sidekick work (SK1, SK8, SK11)

- **Ask** (the default). The supervisor turn does the work itself with the tools it already has: project tools, delegates, read access. This covers research, a plan written to the wiki, cards cut on the board, and an artifact. Its answer is the request's result.
- **Run.** The supervisor (or the toggle) starts a goal run with `kleron_familiar_start({ title, brief, directiveId, worktree?: boolean })`. It creates a `goal` run with `goalRef: null`, linked to the request. Code changes run in a worktree, as goal runs do today. PM-only work (wiki, kanban) runs without one, because those tools write through `toolRoot`/`kanbanFor(ctx)` to the project's board and vault. Starting a run is local, so it is `auto-report` by default and the directive's tiers can make it `ask`.
- **Delegates.** Already available (`gateDelegator`). Serial by default ([[spec-familiar-chains]], owner preference): Familiar hands cheap delegates read, research and drafting work, but not parallel writers. The directive's routing profile sets the delegates' tier floor. The supervisor prompt gets a steer: check each delegate result before reporting it, and re-run with `minTier` raised if it looks wrong. A delegate that reports success with a wrong result is never escalated automatically.
- **Window-bound tools.** These stay out (`gateWindow`). Instead of "open doc X", the result attaches X (§4.7), and the owner opens it from the card.

### 4.6 Pins in (SK10)

- **Renderer.** Move `pinnedCards` out of chat's `ConversationState` into `contextCards`, keyed by tray key. Chat's accessors (`pinnedCardsFor`) become thin reads of the new store. `ContextCardStrip`, `useFileDrop` (drop, paste, paperclip), `context:pin-selection` and `serialize()` work unchanged for Familiar's trays.
- **Sending.** The Tell bar serializes with `imageMode: 'file'`, which works for every brand. `supervise` gains `context: string`, and `buildSupervisorPrompt` fences it as data (D19), next to the owner text that is already fenced (S12).
- **Snapshot.** The request stores non-image pins as display snapshots (title, type, summary) and images as attachment paths, so the thread shows what was shared. This is the same idea as chat's `context-card` parts.
- **Persistence.** Pin trays stay in memory as in chat. Once a request is sent its snapshot is persisted on the card.

### 4.7 Attachments out (SK9)

`FamiliarCardUpdate` gains `attachments?: FamiliarAttachment[]` (§5). They come from two places:

1. **Host collection.** The engine already records run events. When a session's tool result is `kleron_create_artifact` or `kleron_screenshot_artifact`, or a kanban/wiki create, the host attaches the artifact, card or doc to that run's next card update. This does not depend on the model remembering to report.
2. **Agent report.** `kleron_familiar_report` gains an optional `attachments` argument for links and images it found. Image URLs are fetched by the host into `userData/familiar/media/<requestId>/` and stored as paths, never as base64 in the `updates` JSON.

**Rendering** reuses existing pieces: `ChatArtifactCard` for artifacts, the image `<figure>` from `MessageParts.vue`, a `UCard` row for links and files, kanban card chips for cards, and wiki links for docs. Local video opens in `MediaPanel`. Web video is a link row with a thumbnail that opens in Preview or the browser, with no embed (open question 2). Every attachment is a `CONTEXT_CARD_MIME` drag source, so a result can be dragged straight into a chat.

**Link previews** (title, `og:image`) are a host-side fetch, opt-in through `familiar.linkPreviews.enabled` (`tier: 'ungated' // sub-setting of familiar.enabled`, default off). They are cached per URL. The fetched text is untrusted data and never reaches a prompt.

### 4.8 Chats and Familiar, both directions

- **Chat → Familiar.** Two MCP tools for chat agents (not Familiar sessions), gated by `familiar.enabled`:
  - `kleron_familiar_handoff({ text, directive?, pins? })` → `{ requestId }`. Creates a request with `source: 'chat'` and back-links the conversation.
  - `kleron_familiar_result({ requestId })` → `{ state, headline, body, attachments }`. Lets a chat agent pick up Familiar's research.
  - The names avoid `kleron_familiar_request`, which is the approval ask.
- **Familiar → chat.** **Continue in chat** on a request (§4.1). Attachments drag into chat as pins. A request opened from a chat shows a link back to it.
- **Chat UI.** **Hand to Familiar…** on a chat message's context menu (§4.2).

### 4.9 Experience modes

Everything sits under `familiar.enabled` (`min: 'advanced'`, WS24). New keys are sub-settings and declare `tier: 'ungated'`. The chat-side MCP tools are not advertised when `familiar.enabled` is off.

## 5. Data shapes (draft)

```ts
// Project access: the ceiling. Replaces the ceiling half of Mandate.
interface ProjectAccess {
  id: string
  kind: 'project' | 'personal'
  projectRoot: string | null
  status: 'draft' | 'active' | 'paused'
  allowance: MandateAllowance
  agent: MandateAgent | null
  /** Agent for supervisor turns; null uses `agent`. Open question 5. */
  supervisorAgent?: MandateAgent | null
  routingProfile: string | null
  tierOverrides: TierOverrides // the ceiling
  channels: FamiliarChannel[]
  checks: string[]
  humanLabels?: string[]
  approvedAt: number | null
  createdAt: number
  updatedAt: number
}

// Directive: scope. Many live per access. The UI calls these Mandates.
interface Directive {
  id: string
  accessId: string
  name: string
  /** One line; Jev's option criterion and the supervisor snapshot's label. */
  purpose: string
  body: string
  status: 'live' | 'draft' | 'paused'
  isDefault: boolean
  match?: { labels?: string[]; workstreams?: string[]; sources?: RequestSource[] }
  agent?: MandateAgent
  routingProfile?: string
  /** Tighten-only, checked against the access ceiling. */
  tierOverrides?: TierOverrides
  budget?: { dailyCapUsd?: number; runsPerDay?: number }
  schedule?: MandateSchedule | null
  /** Needed only when it schedules or overrides the agent (SK6). */
  approvedAt: number | null
  createdAt: number
  updatedAt: number
}

type RequestSource = 'tell' | 'ui' | 'chat' | 'schedule'

interface RequestFiling {
  by: 'explicit' | 'supervisor' | 'rule' | 'jev' | 'default'
  directiveId: string
  confidence?: number
  transport?: string
  reason?: string
}

// familiar_cards: kind gains 'request'; a request card also stores:
interface RequestCardFields {
  source: RequestSource
  filing: RequestFiling
  pins: Array<{ type: ContextCardType; title: string; summary?: string; path?: string }>
  conversationId?: string // when source === 'chat'
}

// FamiliarCardAuthor gains 'owner' (replies). FamiliarCardUpdate gains:
type FamiliarAttachment =
  | { kind: 'artifact'; artifactId: string; artifactType: ArtifactType; title: string; version: number }
  | { kind: 'image'; path: string; caption?: string; sourceUrl?: string }
  | { kind: 'link'; url: string; title?: string; note?: string; thumbPath?: string }
  | { kind: 'file'; path: string; title?: string }
  | { kind: 'card'; taskId: string; title: string }
  | { kind: 'doc'; name: string; title: string }
  | { kind: 'video'; url?: string; path?: string; title?: string; thumbPath?: string }

// runs gain: directive_id TEXT, request_id TEXT (nullable).
// ownerships gain: directive_id TEXT.
// New table filing_log(request_id, from_directive, to_directive, by, at).
```

## 6. Cards (cut 2026-10-29)

All are labelled `p2.7`. WS31-52..61 are done; WS31-62 is open. Run WS31-47 and WS31-38 (the P2.4 and P2.5 acceptance passes) before WS31-52, so the split starts from a verified baseline. WS31-53 and WS31-54 have no dependencies and can start right away.

| Card | Scope | Depends on |
|---|---|---|
| WS31-52 | **Project access + directives: data and engine.** Migration, `accessFor` + explicit `directiveId` through `submitGoal`/`assign`/`supervise`/chains, prompt builds use the directive body, ledger sub-budgets, brief/uptime/snapshot. | WS31-47, WS31-38 |
| WS31-53 | **Shared pin trays.** Move trays into `contextCards` by tray key, Tell bar pin strip, `supervise` `context`, pin snapshot. | — |
| WS31-54 | **Card attachments.** Type, host collection from run events, `kleron_familiar_report` attachments, media fetch to `userData`, renderers, drag-out as pins, long answers → artifact (SK11). | — |
| WS31-55 | **Project access + directive UI.** Split `FamiliarMandateForm`, seed Sidekick, approval rules (SK6), `@directive` in the Tell bar. | WS31-52 |
| WS31-56 | **Request threads.** `request` card kind, `owner` replies, resumable supervisor sessions, the bubble that grows in place and expands, Continue in chat for requests. | WS31-52 |
| WS31-57 | **Link previews + video.** Opt-in preview fetch, video link rows, local video → MediaPanel. | WS31-54 |
| WS31-58 | **Filing.** Supervisor filing, match rules, Jev `choice`, default, filing badge, re-file, `filing_log`, untrusted-source restriction. | WS31-52, WS31-56 |
| WS31-59 | **Sidekick runs.** `kleron_familiar_start`, the Ask / Run toggle, delegate verification steer, routing floors per directive. | WS31-52, WS31-56, WS23-13 |
| WS31-60 | **Hand to Familiar… entry points.** Kanban card, file tree, selection, chat message, avatar drop target. | WS31-53, WS31-56 |
| WS31-61 | **Chat bridge.** `kleron_familiar_handoff` / `kleron_familiar_result` for chat agents, back-links. | WS31-56, WS31-59 |
| WS31-62 | **P2.7 acceptance.** Two live directives, a filed and threaded request with rich results, a hand-off from chat, WS31-47/38 regression. | all of the above |

Outside this phase, the read-only-by-default delegate fix is **WS23-13**. SK8 and WS31-59 depend on it, but it ships independently.

## 7. Open questions

1. **Thread layout at wide widths:** expand inline everywhere, or a list plus reading pane when the panel is wide? Leaning toward inline in the dock and a reading pane at wide widths.
2. **Web video:** link out only (current proposal), or a sandboxed embed? Embedding needs a WebContentsView surface like artifacts, and D19 treats web content as untrusted.
3. ~~**Requests with no project in scope:** run against the active repo, or always ask?~~ **Answered 2026-10-30:** the active repo's project access, bound when the request opens and kept if you switch repos ([[spec-familiar]] D16 amendment).
4. ~~**Hand-offs from agents:** is the "no broader than Sidekick" limit enough, or should agent hand-offs always go to Sidekick?~~ **Answered 2026-10-30:** the limit is enough, and it applies only to chat-agent hand-offs (and P3 events). Your own requests are trusted (WS31-66).
5. **Supervisor agent:** should project access carry its own `supervisorAgent`, so a directive that swaps in a small model doesn't also get a weak supervisor? *Still open; not built.*
6. ~~**Naming:** keep "Mandates" in the UI for directives, or rename both?~~ **Answered 2026-10-30:** rename all the way through. The UI says Project access and Directives, and the code, store and IPC drop "mandate" (WS31-63).
7. **Directive sub-budgets:** are they worth having at v1, or is the project cap enough?
