# Design Handoff — Unifying Conversations & Agents

**Status:** design spec for a future 0.9 phase (not yet implemented)
**Prereq landed:** load-ordering coupling fix (Part A) — agent run titles now
populate from `chatStore.conversations` regardless of whether the chat sidebar
has mounted. See `src/renderer/src/stores/chat.ts` (`init()` + `onProjectOpen`).

---

## Problem & framing

Kleron surfaces the same work twice: the **chat sidebar** (conversations) and
the **Agents panel** (agent runs). These were never genuinely two data sources —
an `AgentRun` is keyed by `conversationId` and derives its title live from the
conversation summary, never copying it. It's **one source projected two ways**.

The conceptual discord is **granularity + product direction**:

- An **"agent"** is the *model/harness combo doing work*. A conversation is just
  *one kind of context* it is anchored to.
- In **0.9**, the other anchor is a **task card / automation** with **no
  conversation** — only a log/results/prompts. So `AgentRun` must stop being
  conversation-locked.
- The **chat sidebar stays canonical** for the conversation world but cannot
  host *all* agents (task-anchored ones have no conversation).
- The **Agents panel shrinks** to a **live, cross-context monitor** ("what's
  running now", across conversations + future task cards) plus worktree ops —
  not a parallel persistent chat history.
- Casual chats vs. orchestrated tasks are **visibly different tiers**; the
  discriminator today is `worktreeId` presence (FAFO/`(main)` vs. isolated
  worktree). Task-anchored agents become a future **third** tier.

### Decisions (locked)

| Topic | Decision |
|-------|----------|
| Run anchor | **Polymorphic now** (`conversation \| task`); implement conversation case only. |
| History/recent | **Slim, session-scoped, in-memory** recent list. No cross-session persistence of run history for conversation-anchored runs. |
| Navigation | Clicking a conversation-anchored recent entry routes to the (already-persisted) conversation. |
| Panel role | Agents panel = live agent-activity monitor + worktree ops; sidebar = canonical entity list. |
| Future task/automation agents | Get their own results/log UI (out of scope here). |

---

## B1 — Polymorphic run anchor

**Today:** `AgentRun` keyed by `(conversationId, model)`; `agent_runs` PK is
`(conversation_id, model)`; in-memory key scheme is `convId::model`
(`src/renderer/src/stores/agentRuns.ts`); title derived from conversation summary.

**Target** (`src/shared/agents/run.ts`):

```ts
type RunAnchor =
  | { type: 'conversation'; conversationId: string }
  | { type: 'task'; taskId: string }            // future (kanban/automation)

interface AgentRun {
  anchor: RunAnchor          // replaces bare conversationId as identity
  terminalId: string
  agentLabel: string
  model: string
  agentIcon?: string
  title: string              // derived: conversation title OR task-card title
  status: AgentRunStatus     // running | idle | done | error | timed-out
  worktreeId?: string        // tier signal: present = isolated, absent = FAFO/(main)
  branch: string             // worktree branch or MAIN_BRANCH_LABEL '(main)'
  costUsd: number; turnCount: number; filesChanged: number
  startedAt?: string; updatedAt?: string
}
```

**Schema migration** (new `src/main/services/migrations/sql/00X_run_anchor.sql`):

- Add `anchor_type TEXT NOT NULL DEFAULT 'conversation'`.
- Add nullable `task_id TEXT`; make `conversation_id` nullable.
- CHECK: exactly one anchor id present per `anchor_type`
  (`anchor_type='conversation'` ⇒ `conversation_id` set, `task_id` null; vice
  versa).
- Unique key `(anchor_type, anchor_id, model)` replacing the old composite PK.
- Preserve existing rows by backfilling `anchor_type='conversation'`.

**Store** (`agentRuns.ts`):

- Replace `convId::model` key with anchor-aware `makeKey`/`parseKey`
  (`conversation:<id>::<model>` / `task:<id>::<model>`).
- Rename `dropConversation(convId)` → `dropAnchor(anchor)`; keep a
  `dropConversation` shim that forwards, since the chat store calls it when a
  conversation is deleted.
- Title resolution: conversation summaries today; add a task-store lookup branch
  (inert until kanban exists).

**Implement the conversation branch only.** The `task` branch is typed and
schema-ready but unreachable until the kanban/task-card panel lands.

**Shared/IPC touch points:** `src/shared/chatDb.ts` (`UpsertAgentRunInput`,
`PersistedAgentRun`), `src/main/ipc/chatDbHandlers.ts` (`chat:upsertAgentRun`,
`chat:listAgentRuns`, `chat:deleteAgentRun`), `src/main/services/ChatDatabase.ts`
(`upsertAgentRun`, `getAllAgentRuns`, `deleteAgentRun`).

---

## B2 — Persistence policy (session-scoped history)

Recent/history is **not** persisted across sessions for conversation-anchored
runs:

- Stop reloading persisted runs into the panel as cross-session "history" on
  project open. Revisit `loadPersisted()` (`agentRuns.ts` ~L345) and its
  `onProjectOpen` reload (~L456).
- The durable record of a conversation run **is the conversation**; clicking a
  completed recent entry routes there via `switchConversation`.
- Keep `agent_runs` persistence as the foundation for **future task/automation
  run logs** (no conversation to fall back on) — those need a dedicated
  results/log UI, out of scope here.

> Open implementation choice for the executing phase: whether conversation-
> anchored runs persist to `agent_runs` at all, or whether the table becomes
> task-only. Recommendation: keep writing them (cheap, cascades on conversation
> delete) but **do not** surface reloaded rows as a cross-session history list.

---

## B3 — Agents panel shrinks → live monitor + slim recent

`src/renderer/src/components/panels/AgentsPanel.vue`:

- **Active section** (`runningRuns`: running/idle) stays prominent — now spans
  all anchors.
- **History section** → a **slim, collapsed, session-scoped "Recent"** list of
  this session's completed runs (`historyRuns`, but sourced from in-memory
  session state, not reloaded persistence). Clicking a conversation-anchored
  entry opens that conversation. `clearHistory()` becomes a session-clear (no
  per-row DB delete needed once persistence no longer backs the list).
- **Worktree ops** (Preview/Merge/Delete) remain, gated on live worktree
  binding (`AgentRunCard.vue` ~L117–148, worktree computed ~L198 via
  `worktreesStore.byConversationId`). Note: that lookup is conversation-keyed —
  generalize to the anchor when task worktrees become real.

---

## B4 — Sidebar as canonical entity list + visible tiers

`src/renderer/src/components/chat/ChatSidebar.vue` (already renders a status
dot badge — extend it):

- Each conversation row shows live status and reveals its run metrics
  (cost/turns/files) on expand/hover, making the conversation the home of its
  own run detail.
- **Visible tiers** via icon/section/badge:
  - casual chat — no worktree (`worktreeId` absent, branch `(main)`)
  - orchestrated/isolated task — has `worktreeId` / branch ≠ `(main)`
  - (reserved) task-card/automation agent — future third treatment.

---

## B5 — Vocabulary

- **Conversation** — a chat thread (sidebar entity).
- **Agent** — the model/harness actor doing work.
- **Run** — one agent working one anchor (conversation or task).
- The Agents panel is the live **agent-activity** monitor, not a chat list.

---

## Verification (for the executing phase)

1. `npm run lint && npm run typecheck`.
2. **Schema round-trip:** migrate a DB with existing `(conversation_id, model)`
   rows; confirm they backfill to `anchor_type='conversation'` and still load
   and render.
3. **Anchor identity:** runs key/dedupe correctly via the anchor; deleting a
   conversation still prunes its runs (`dropConversation` shim).
4. **Session-scoped recent:** complete a run, confirm it appears in "Recent";
   reopen the project and confirm it is **not** resurrected as history; clicking
   a recent entry navigates to its conversation.
5. **Panel/sidebar UX:** Agents panel shows only active + slim recent + worktree
   ops; sidebar rows show status + tier treatment + metrics on expand.
6. Regression: multi-model conversation still produces correct per-model runs;
   worktree Preview/Merge/Delete still function.
