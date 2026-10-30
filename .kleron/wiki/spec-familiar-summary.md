---
title: 'Spec: Familiar summary feed, live timeline and steering'
created: '2026-10-27T22:48:32.426Z'
updated: '2026-10-30T17:30:00.000Z'
---
# Spec: Familiar summary feed, live timeline and steering

Workstream: **WS31 Familiar**. Extends [[spec-familiar]] with a new phase, **P2.5**, ahead of P3 ([[spec-familiar-p3]]).
Status: **design scoped 2026-10-27** in a Q&A. Cards cut the same day as WS31-28..38 (§6), all done. Since P2.7 ([[spec-familiar-sidekick]]), owner asks are **requests** rather than one-shot `steer` cards, "mandate" reads as project access + directive, and `@mandate` scoping is `@directive`. The brief's digest card becomes prose with details (WS31-70) and, in P3, a request you can reply to.

## 1. Why

Familiar works today, but it is hard to follow:

- The run timeline is static. You press Refresh to see new lines, and it reads oldest first.
- An approval shows a one-line summary and a raw JSON payload. You learn *what* the agent wants to do, but not *how* or *why*.
- With several runs going, there is no one place where Familiar tells you what is happening.
- You cannot redirect a run while it works. The only options are stop, resume, or continue in a chat, and continuing in a chat is too heavy for "skip the Jira adapter, it's blocked upstream".

This phase turns the Inbox into a **Summary feed** of readable cards, makes the timeline **live**, and adds **Tell Familiar…**, a single prompt that steers runs and Familiar's own state.

## 2. What exists today

- **Timeline** (`src/renderer/src/components/panels/familiar/FamiliarRuns.vue`): it lists `run_events` oldest first. It re-reads when the run's state or cost changes, or when you click Refresh. Every event has a `seq`, so fetching only events after a given `seq` is cheap.
- **Push channel**: main already broadcasts `familiar:changed` with a `topic` (`src/renderer/src/stores/familiar.ts`, `onFamiliarChanged`). There is no per-event topic yet.
- **Inbox items** (`src/shared/familiar/types.ts`, `InboxItem`): `approval`, `run` (stopped runs), `catch-up` and `brief`. An approval card renders `approval.summary` plus `payloadText(payload)` in a `<pre>` block.
- **Approval data**: action class, brand, tool, a one-line `summary` and a `grant`. There is no free-text "why" field. Agents ask through `kleron_familiar_request` (`src/main/familiar/prompt.ts`). The gate also queues approvals itself when it denies a call (`RunEngine.ts`, the `deny-queue` branch).
- **Notices** (`src/main/familiar/notifier.ts`): `approval`, `blocked` and `report`.
- **Brief** (`src/main/familiar/brief.ts`): templated sections, plus an optional model-written summary line billed to `host:brief`.
- **Steering primitives**: runs go through `LocalAgentExecutor`. It holds a live `AgentSessionService` conversation whose interface has `sendUser()` and `interrupt()` (`src/main/services/executors/LocalAgentExecutor.ts`). The RunEngine does not expose them. `FAMILIAR_VERIFIED_BRANDS` is `['claude']`, so the persistent stream-json session is the only steering path to support for now.

## 3. Decisions

| # | Decision |
|---|---|
| S1 | The timeline renders **newest first**, with no sort toggle. New lines arrive at the top, so Live never forces scrolling. |
| S2 | The timeline has a **Live** toggle. It is on by default while the run is `running`, and hidden for finished runs. While Live is off, new lines collect behind an "N new" chip instead of shifting the list. |
| S3 | Live shows **run events plus agent activity**: gate decisions and state changes, plus the agent's tool calls and short text excerpts. It is not a full transcript. |
| S4 | **The Inbox becomes the Summary feed.** Cards replace the rows. Every action shown today (Approve, Deny, Resume, Discard, Continue in chat, catch-up) is kept, now inline on a card. The raw payload sits behind a **Details** disclosure. |
| S5 | **Each run has one living card** that updates in place: status, progress, what's next. Approvals and blockers render as action cards nested under their run's card. |
| S6 | **The agent writes the cards and the host fills gaps.** The agent posts through a new `kleron_familiar_report` tool. `kleron_familiar_request` requires a `why`. When the agent stays quiet, a cheap host model summarizes run events at fixed milestones (§4.4). |
| S7 | **The brief becomes the feed's digest card** ("while you were away"), pinned at the top until read. The Brief tab stays for history and the full markdown. |
| S8 | **Tell Familiar…** is one prompt bar at the top of the feed. With no scope it acts across all runs and mandates. `@run` or `@mandate` pins it to one. |
| S9 | The steering prompt runs a **supervisor turn on the scoped mandate's default agent**. An unscoped prompt uses the personal mandate's agent. It bills to that mandate's daily $ cap. |
| S10 | A steering prompt may change: **live run direction** (injected into the session, optional interrupt), **run lifecycle and budget** (pause, stop, resume, requeue, reprioritize, raise the run's cap, switch its model), **run-scoped mandate overrides** (expire with the run, carry into its resume runs), and **persistent edits** to mandates, upkeep jobs and policy tiers, which take effect only through a confirmed proposal (S11). |
| S11 | **Persistent edits are proposals.** Changes that *tighten* (a lower cap, a stricter tier, a paused job) apply at once and are reported. Changes that *loosen*, and every edit to mandate instruction text, wait as a proposal card with a diff and an **Approve** button. |
| S12 | **Owner steering is trusted input, but it is fenced.** It reaches the run labelled as an owner instruction, separate from the untrusted-content fence in D19. It still cannot mint grants: outward actions keep D13's one-shot grants, approved on the approval card. |

## 4. Design

### 4.1 Live timeline

- Main broadcasts a new `familiar:changed` topic, `events`, carrying `{ runId, seq }` and coalesced to about 4 per second per run.
- The store gains `runEvents(runId, { afterSeq })`. The panel appends new events, and a full re-read happens only when the selected run changes.
- The list is rendered reversed (S1). The Live toggle is a `USwitch` in the Timeline card header. The Refresh button stays for finished runs.

### 4.2 Agent activity in the timeline (S3)

- RunEngine subscribes to the executor's stream events for active runs (`LocalAgentExecutorDeps.onStreamEvents`). It condenses them into `run_events` of kind `activity`:
  - a tool call: `toolName`, the one-line `summary`, a clipped `toolInput`, and later a clipped result `content`. This is the shape of chat's `ToolUsePart` and `ToolResultPart`, so the timeline can render rows with `ChatToolCard` (§4.6). Build `summary` with the same helper chat uses to fill `ToolUsePart.summary`. Confirm which helper that is when cutting the card.
  - assistant text: the first ~200 characters of each finished message
- Text deltas are never stored. A cap per run (for example 500 activity rows) drops the oldest activity rows first and never drops gate or state events.
- Activity is persisted, so a finished run keeps its story.

### 4.3 Summary feed (S4, S5, S7)

The renderer builds the feed from cards plus today's inbox items:

| Today | In the feed |
|---|---|
| Running or queued run | Its living run card: headline, latest report, what's next, cost, a link to the timeline |
| `approval` | An action card under its run card. It shows the headline (the summary), **Why** (from the agent), **What will happen** (the grant in plain words: "push `familiar/ws30-8` to `origin`"), Approve / Deny, and the raw payload under Details |
| `run` (stopped) | The run card in its stopped state, with Resume / Discard / Continue in chat |
| `catch-up` | A card with its offer actions |
| `brief` | The digest card, pinned until read |
| Steering result | A "Familiar did…" card that lists each action the supervisor took, linked to the runs it touched |
| Proposal (S11) | A diff card with Approve / Reject |

Card shells use `UCard`, `UBadge`, `UButton` and `UCollapsible` for Details. Inside them, reuse the chat renderers listed in §4.6. No custom CSS and no colored left stripes.

### 4.4 Agent reports and host fallback (S6)

- **`kleron_familiar_report { headline, body?, next? }`** updates the calling run's card. Earlier reports stay in the card's history.
- **`kleron_familiar_request`** gains a required `why`, plus an optional `impact` field. The run prompt says what a good `why` contains: the goal it serves, and what the agent checked first.
- **Gate-raised approvals** (`deny-queue`): the denial message tells the agent to call `kleron_familiar_request` with a `why`. If it hasn't by the end of its turn, the host fallback writes one.
- **Host fallback** runs a cheap routed model (taskClass `read-digest`, billed to `host:summary`) over the run's recent events and goal. It runs when:
  - an approval was queued without a `why`
  - a run stopped (done, failed, parked or interrupted) without a report since its last state change
  - a running run has posted no report for `familiar.summary.quietMinutes` (default 15)
- Host-written text is marked `author: 'host'` so the UI can show where it came from.

### 4.5 Tell Familiar… (S8–S12)

- **UI**: `UChatPrompt` (or `UTextarea` with a send button) at the top of the feed, with `@` scope suggestions for runs and mandates. Command palette entry: **Familiar: Tell Familiar…**, with a shortcut.
- **Supervisor turn**:
  - It is a short run with trigger `steer`, on the scoped mandate's default agent (S9).
  - It gets no worktree and no writer lease. It is read-only on the repo's code.
  - On a project mandate it also gets that project's Kleron tools (profile `supervisor`): board, wiki, workstreams, artifacts and chat search, bound to the mandate's root. Card, wiki and workstream edits are `pm-write` under the mandate's tier; one the mandate would ask for is refused, never queued. It doesn't get the tools for a run's own card (`kleron_task_status`, `_in_review`, `_blocked`), nor any window, settings or preview tool. On the personal mandate, which has no project, it gets none of these (profile `personal-supervisor`). A chain coordinator turn keeps `pm-write` at `never`.
  - It is given Familiar state (runs, mandates, pending approvals, recent cards) and these tools:
    - `kleron_familiar_brief { day? }`: the latest daily brief or one day's, with the other days that have one (every Familiar session but a coordinator's gets it)
    - `kleron_familiar_runs`: list runs and read one
    - `kleron_familiar_steer { runId, message, interrupt? }`
    - `kleron_familiar_run_control { runId, action: pause | stop | resume | requeue | prioritize }`
    - `kleron_familiar_run_budget { runId, capUsd?, agentId? }`
    - `kleron_familiar_override { runId, instructions?, limits? }`: run-scoped and expires with the run
    - `kleron_familiar_propose { target, change }`: persistent edits, classified per S11
- **Steering a run**, by `RunEngine.steer(runId, text, { interrupt })`:
  - a running run gets `sendUser` into its session at the next turn, or `interrupt` first if asked
  - a queued run stores the instruction and prepends it when the run starts
  - a stopped run is resumed with the instruction
  - every steer is written to the audit log
- **Overrides** are stored on the run (`run.overrides`) and copied into its resume runs. The run prompt reads them ahead of the mandate's own instructions.

### 4.6 Reusing chat renderers

Audited 2026-10-27 in `src/renderer/src/components/chat/`. Reuse these. Do not build Familiar look-alikes.

| Feed need | Reuse | Notes |
|---|---|---|
| Approval **Details** (raw payload) | `ToolResultJsonTree.vue` (`value: unknown`) | No coupling. Replaces the inbox's `<pre>` directly. Caps each level at 100 children. Primitives render as one mono span. |
| Timeline tool rows (S3) | `ChatToolCard.vue` (`toolUse: ToolUsePart`, `result?: ToolResultPart`) | Needs part objects, not a bare `{tool, input, result}`. That is why §4.2 stores that shape. Reads `chat.tools.autoExpandMode`. Its file, card and wiki links resolve against the open project, not the Familiar worktree, so check them or turn them off for worktree paths. Kleron tool calls get the rich widgets for free. |
| Tool output inside a row | `ToolResultBody.vue` (`blocks: ResultBlock[]`) | Pass `{ kind: 'json', value }` for parsed payloads. `parseToolResult` takes a string only. |
| Text proposals (mandate instructions) and Approve/Reject | `ChatPlanCard.vue` (`content`, `status`, `disabled`; emits `approve`/`reject`) | Markdown only, no store. The feed's parent handles the emits. |
| Diffs for repo-file proposals or run changes | `ChatDiffCard.vue` (`files: DiffCardFile[]` with `patch`) | Without `baselineSha` it rebuilds both sides from the patch, with no git call. It takes unified diffs only. Familiar's `{ path, original, modified }` review diff needs converting to a patch first. |
| Settings, cap and tier proposals | The row pattern from `KleronSettingsWidget.vue` (label plus new-value badges) | The widget is tied to a `WidgetSpec`. Lift its row markup, or feed it a settings-shaped spec. Decide when cutting card 9. |

**Not reusable:**
- `ChatPermissionPrompt.vue` and `permissionCard.ts`: they decide through `useChatStore`'s permission broker and its "Always allow" mode switch, and they take `PermissionRequest`, not `Approval`. Familiar approvals keep `familiar.approve` and `familiar.deny`. Match the prompt's visual layout so approvals look the same in chat and in the feed.
- `ChatChangesCard.vue`: tied to `useWorktreesStore` per conversation.
- `KleronCardWidget.vue`: tied to `useKanbanStore`.
- `RoundCardList.vue`: this one *could* render a timeline, but it injects chat conversation context through `RoundGroupView`. Use `ChatToolCard` rows instead.

### 4.7 Relation to P3

P3's push relay and email channel carry feed cards: titles and counts only (§9 of [[spec-familiar]]), with a deep link to the card. P3's conditional policy rules are what a confirmed proposal (S11) can write.

## 5. Data shapes (draft)

```ts
// src/shared/familiar/types.ts
export type FamiliarCardKind = 'run' | 'action' | 'digest' | 'steer' | 'proposal'
export type FamiliarCardAuthor = 'agent' | 'host' | 'supervisor'

export interface FamiliarCardUpdate {
  at: number
  author: FamiliarCardAuthor
  headline: string
  body?: string // short markdown
  next?: string
}

export interface FamiliarCard {
  id: string
  kind: FamiliarCardKind
  runId: string | null
  mandateId: string | null
  approvalId?: string // kind 'action'
  proposal?: FamiliarProposal // kind 'proposal'
  updates: FamiliarCardUpdate[] // newest last; the card shows the latest
  readAt: number | null
  createdAt: number
  updatedAt: number
}

export interface FamiliarProposal {
  target: { kind: 'mandate' | 'upkeep' | 'policy'; id: string }
  before: unknown
  after: unknown
  effect: 'tighten' | 'loosen' // loosen and instruction edits need Approve
  status: 'pending' | 'applied' | 'rejected'
}

export interface RunOverrides {
  instructions?: string
  capUsd?: number
  agentId?: string
  setByCardId: string
}

// ApprovalRequest gains:  why: string; impact?: string
// RunEvent.event gains (maps 1:1 onto ToolUsePart / ToolResultPart for ChatToolCard):
//   { kind: 'activity'; callId?: string; toolName?: string; summary?: string;
//     toolInput?: Record<string, unknown>; result?: string; text?: string }
// RunEvent.event gains:   { kind: 'steer'; message: string; interrupt: boolean; cardId: string }
// Run.trigger gains:      'steer'
```

Store: a `familiar_cards` table in the Familiar SQLite store (`src/main/familiar/store.ts`). Settings, all `tier: 'ungated'` as sub-settings of `familiar.enabled`:

- `familiar.timeline.liveDefault` (bool, default true)
- `familiar.summary.hostFallback` (bool, default true)
- `familiar.summary.quietMinutes` (number, default 15)

## 6. Cards (cut 2026-10-27)

| Card | Scope | Depends on |
|---|---|---|
| **WS31-28** Live timeline | The `events` topic, `afterSeq` fetch, newest first, the Live toggle and the "N new" chip | — |
| **WS31-29** Card model | Shared types, the `familiar_cards` table, IPC and preload, the inbox-to-card mapping in main. Shapes land first | — |
| **WS31-30** Timeline activity | Condensed stream events in `run_events`, in part-compatible form, with the per-run cap. Rendered with `ChatToolCard` (§4.6) | 28, 29 |
| **WS31-31** Feed UI | Living run cards, explained action cards (Details via `ToolResultJsonTree`, layout matching `ChatPermissionPrompt`), the digest card. Replaces `FamiliarInbox.vue`'s rows | 29 |
| **WS31-32** Agent-authored cards | `kleron_familiar_report`, the required `why` on `kleron_familiar_request`, rationale for gate-raised approvals, prompt updates | 29 |
| **WS31-33** Host fallback | Milestone summaries through the brief's router path, `host:summary` billing, `author: 'host'` | 32 |
| **WS31-34** Steering plumbing | `RunEngine.steer` for live, queued and stopped runs, owner-instruction framing, per-brand capability, audit | 29, 30 |
| **WS31-35** Supervisor turn | The `steer` trigger, control, budget and override tools, run-scoped overrides carried into resume runs, the steer card | 32, 34 |
| **WS31-36** Proposals | Tighten/loosen classifier, proposal cards rendered with `ChatPlanCard`, `ChatDiffCard` and the `KleronSettingsWidget` row pattern (§4.6) | 31, 35 |
| **WS31-37** Tell Familiar… bar | Prompt bar, `@` scoping, Steer… entry points, palette entry and shortcut | 31, 35 |
| **WS31-38** Acceptance | Two concurrent runs, one steered mid-turn, an explained approval, an approved proposal | all |

Order: 28 and 29 in parallel → 30, 31, 32 → 33, 34 → 35 → 36, 37 → 38. WS31-30 and WS31-34 both edit `RunEngine.ts`, so they are serialized.

## 7. Open questions

1. **Approving through steering.** Should "go ahead and push it" in Tell Familiar… approve a pending approval? S12 says no today: you approve on the card. Revisit if this proves to be friction.
2. **Classifying loosen vs tighten** works for numbers and tiers. Free-text instruction edits always count as loosen (S11). Is that too strict for small wording fixes?
3. **Steering other brands.** When Codex or Cursor join `FAMILIAR_VERIFIED_BRANDS`, steering needs a per-brand capability check, using the same rule as chat's capability-gated interrupt (WS10).
4. **Host fallback cadence.** Is 15 quiet minutes right? Should a run's card also refresh at every state change, even without a report?
