---
title: 'Spec: Familiar Conversational Feed'
created: '2026-12-09T22:17:55.494Z'
updated: '2026-12-09T22:17:55.494Z'
---
# Spec: Familiar Conversational Feed

**Status:** Implemented, 2026-12-09.  
**Related:** [[spec-familiar-squad]], [[spec-squad-hardening]].

---

## 1. Why

Familiar threads (both in the Hub and in `FamiliarThreadPopover.vue`) currently feel like a flat log of system cards rather than an ongoing conversation with a teammate:

- `FamiliarAvatar.vue` only appears in the thread header, never in the message stream.
- Assistant replies show a generic model `UBadge` (`Claude Sonnet`, etc.) instead of the Familiar's identity.
- Each job emits 2–4 stacked bordered `SquadJobLine` system boxes (`Started` → `In review` → `Done`, plus `Steered` repeating what the user just typed).
- While a job is actively running, the thread goes silent until the job finishes.
- There is no lightweight feedback loop (reactions or quick corrections) in the thread.

---

## 2. Design Decisions (Locked)

| # | Decision | Details |
|---|---|---|
| **CF1** | **40px `FamiliarAvatar` in the stream** | Familiar replies and job updates lead with a 40px `FamiliarAvatar` whose expression reflects the moment (`done`, `working`, `needs`, `idle`). |
| **CF2** | **Model-aware grouping** | Consecutive Familiar items group under a single avatar and `Name · time · model` header with tighter spacing (`mt-1.5`). A group breaks whenever a user message intervenes **or the model changes**. Follow-up rows keep a matching 40px left gutter that reveals a short hover timestamp. |
| **CF3** | **Model beside timestamp** | In Familiar threads, replace the standalone model `UBadge` with `Name` + muted `time · model` (e.g. `2:14 PM · Claude Sonnet 5.5`). The Familiar is the speaker; the model is quiet metadata. |
| **CF4** | **Folded, borderless job footers** | Consecutive/related `squad-job-line` events for the same `jobId` fold into a single living row showing the latest state, with a clean borderless inline metadata strip (`badge · space · branch · PR · N steps · Open job chat`) and an expandable step timeline. Raw persisted messages remain unchanged for compaction and search. |
| **CF5** | **Real user responses in flow** | Replies, ask answers, and job steers render as right-aligned `UChatMessage` bubbles (`UserMessage.vue`) with a subtle `↳ Answered …` / `↳ Steered …` context line. Steering no longer appends a duplicate `You told "…"` system box underneath the user bubble. |
| **CF6** | **Deterministic live activity one-liner** | While a Familiar has a `running` job, an ephemeral italic one-liner sits beneath the active job update, driven deterministically from live `tool_use` stream events on `job.chatId` (zero latency, zero extra tokens, offline/Ollama safe — not Jev). Replaces itself in-place and disappears once the job finishes. |
| **CF7** | **Agent-compiled user feedback** | Feedback bar (`👍`, `👎`, `Teach`) is hover-only (clean at rest). **Silent `👍`** stores lightweight reaction metadata on the message with zero LLM turn (pinned as a compact reaction chip and passed passively in next-turn context). **`👎` / `Teach` with a note** sends a real user turn into the Familiar's thread so **the Familiar itself** replies and calls `kleron_squad_remember`, surfacing a subtle `Saved to memory` indicator. |
| **CF8** | **Popover sizing (shipped)** | `FamiliarThreadPopover.vue` defaults to `560 × 680px`, viewport-clamped, with drag-to-resize handles persisted via `usePopoverResize.ts` (`73b65615`). |

---

## 3. Architecture & Existing Seams

- **Thread detection:** `Chat.vue` already resolves `threadFamiliar: SquadRosterEntry | null` and passes `:timestamps="!!threadFamiliar"` to `ChatMessageList.vue`. Passing `:familiar="threadFamiliar"` into `ChatMessageList.vue` gives the message list everything it needs without touching non-Familiar chats.
- **Folding without destructive mutation:** `ChatMessageList.vue` already runs `foldStopMarkers(props.messages)` as a pure view-model pass. We extend that pure pipeline with `foldSquadFeedRows(messages, familiar)` in `src/shared/familiar/squadFeed.ts` so:
  - Persisted SQLite history and compaction (`planCompaction`, `isJobLineMessage`) stay backwards-compatible.
  - Multiple `squad-job-line` messages for the same `jobId` collapse into the latest row with a `steps[]` timeline.
  - `steered` system lines immediately following a user message attach as a `context` label (`Steered <title>`) on that user bubble instead of rendering a separate card.
  - Consecutive Familiar rows compute `grouped: boolean` by comparing speaker role and model label.
- **Deterministic live activity (`src/shared/familiar/liveActivity.ts`):**
  - Pure function `describeLiveToolActivity(toolName, input): { icon: string; text: string } | null`.
  - Handles file reads/edits/writes, grep/search, shell git commands (`git commit`, `git push`, `gh pr create`), test/lint/typecheck/checks (`kleron_run_checks`, `vitest`, `eslint`, `tsc`), and `kleron_squad_remember`.
  - Consumed by `src/renderer/src/composables/useFamiliarLiveActivity.ts`, which listens to `window.api.onParserEvent` filtered to the running job's `chatId` (no new IPC channels required).
- **Feedback & memory:**
  - Silent reactions (`'up' | 'down'`) stored as a lightweight `squad-reaction` part (or message metadata) persisted via `chatStore.persistMessage` / update, and summarized passively in `linesSinceReply` (`useSquadThreads.ts`).
  - Inline `Teach` submits a normal user turn via `sendToThread` (or `deliver`) with a light `[Feedback on previous update]` context prefix so the Familiar compiles its own memory via `kleron_squad_remember`.

---

## 4. Implementation Slices

1. **Slice 1 — Pure feed folding + live activity mapper:**
   - `src/shared/familiar/squadFeed.ts` + unit tests
   - `src/shared/familiar/liveActivity.ts` + unit tests
2. **Slice 2 — Conversational rendering in Familiar threads:**
   - `Chat.vue` → `ChatMessageList.vue` → `ChatMessageItem.vue`
   - `SquadJobLine.vue` (borderless inline footer + expandable steps + Familiar avatar/header/grouping)
   - `AgentMessage.vue` (Familiar avatar + `Name · time · model` + grouping when in a Familiar thread)
   - `UserMessage.vue` (subtle `↳ Steered …` context line)
3. **Slice 3 — Ephemeral live activity one-liner:**
   - `src/renderer/src/composables/useFamiliarLiveActivity.ts` + wiring into the active `Working` row
4. **Slice 4 — Hover feedback + agent-compiled memory loop:**
   - Hover-only `👍` / `👎` / `Teach` bar, pinned reaction chip, passive context injection in `useSquadThreads.ts`, inline `Teach` form, and `Saved to memory` confirmation line.
