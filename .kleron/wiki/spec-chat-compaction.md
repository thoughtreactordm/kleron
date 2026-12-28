---
title: 'Spec: Chat Compaction, Context Relay & Handoff'
created: '2026-12-15T22:42:49.983Z'
updated: '2026-12-15T22:46:38.696Z'
---

**Status:** Design Locked · **WS62** · 2026-12-15 · Related to [[spec-agents-panel-3]], [[spec-codex-app-server]], [[spec-familiar-squad]], [[spec-experience-modes]]

---

## 1. Why

Users keep long-running or frequently referenced conversations inside Chat Groups ([[spec-agents-panel-3]]). Today, Kleron provides almost no visibility or control over context lifecycle:

1. **CLI/ACP compaction is a black box.** Claude Code's `system/status` (`compacting`) and `system/compact_boundary` events fall through `ClaudeStreamParser.onSystem` (`src/main/services/ClaudeStreamParser.ts:736-750`) and are silently dropped. Other harnesses have no compaction handling at all. The only clue a compaction occurred is the `ChatUsageHUD.vue` percentage bar dropping on the next turn.
2. **HTTP & local Ollama providers never compact.** The `http-agentic` loop (Ollama, OpenRouter, Vercel AI Gateway) in `src/main/adapters/http-agentic/session.ts` replays `entry.history` in full forever until the provider errors out or silently truncates (especially painful on local Ollama models).
3. **Repeated compaction still degrades quality.** Even with good summarization, multi-hour chats accumulate drift. Users need low-friction ways to compact intentionally at clean boundaries, inspect/correct what survived, or spin off a fresh session in the same chat group (or distill decisions into `.kleron/wiki/`) while keeping the original thread intact for reference.

---

## 2. Locked Design Decisions

| ID       | Decision                                                | Details                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| -------- | ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **CC1**  | **Normalized `agent:compaction` stream event**          | Add `'agent:compaction'` to `StreamEventType` (`src/shared/streamEvents.ts`) carrying `phase: 'started' \| 'completed' \| 'failed'`, `trigger: 'auto' \| 'manual' \| 'detected'`, `preTokens?`, `postTokens?`, `summary?`, and `checkpointId?`. All harnesses (including Codex WS61-9) and Kleron's own HTTP/Ollama compactor emit through this single event.                                                                                                                                                                                                                                                                                                                                                                                                                         |
| **CC2**  | **Non-destructive persistence**                         | Never delete regular chat messages when compacting (unlike Familiar's `compactConversationMessages` in `src/main/services/ChatDatabase.ts:988-1014`). Users scroll back to reference old turns. A compaction is recorded where it happened, as a `compaction-divider` part in `message_parts`: inside the reply it interrupted, or on its own `role: 'system'` row when no reply had shown anything yet (`/compact`, between turns, before the first output). It is counted when that message is saved, so a replayed turn counts it once. Rows saved before dividers could sit inside a reply still display as they did. In addition, HTTP/Ollama checkpoints store a pointer (`upToMessageId`) rather than deleting history.                                                        |
| **CC3**  | **Timeline & HUD visibility**                           | While `phase === 'started'`, show an inline _"Compacting context…"_ status indicator in the active turn so the chat never appears hung. On `'completed'`, render a collapsible `compaction-divider` (`142k → 29k tokens · auto`) at the point it happened: work done before it stays above, work done after it goes below. `MessageParts.vue` draws one inside a reply, `ChatMessageItem.vue` a standalone row. Track compaction count per conversation in `useUsageStore` (`src/renderer/src/stores/usage.ts`) and surface it + a drift nudge (after `chat.compaction.driftWarningCount`, default `3`) inside `ChatUsageHUD.vue`.                                                                                                                                                    |
| **CC4**  | **Manual `/compact [focus]` & HUD trigger**             | Expose **Compact context** in `ChatUsageHUD.vue` popover, the command palette, and composer `/compact [focus]`. For harnesses that support it (Claude, Codex, Antigravity), forward `/compact <focus>` on the active session; for `http-agentic` (cloud HTTP & local Ollama), invoke Kleron's own compaction pipeline; for harnesses without manual compact (e.g. Cursor, Kiro), disable the trigger with a tooltip explaining why.                                                                                                                                                                                                                                                                                                                                                   |
| **CC5**  | **Two-stage HTTP & local Ollama context management**    | For Ollama, OpenRouter, and Vercel AI Gateway (`src/main/adapters/http-agentic/`): **Stage 1 (Tool-Result Pruning)** replaces stale `role: 'tool'` payloads older than a recency window (`N` turns) with compact stubs (`[tool_name output pruned — N chars; re-run if needed]`), reclaiming headroom with minimal reasoning loss. **Stage 2 (Rolling Checkpoint Summary)** runs when estimated/reported tokens still exceed `chat.compaction.httpTriggerRatio` (default `0.78`) of `contextLimit`. Summarization uses `hostCompletion` (`cheap` tier by default), automatically falling back to the active local Ollama model (or `local` tier) when running locally / offline so both cloud HTTP and local Ollama work reliably, with a deterministic `plainDigest` final fallback. |
| **CC6**  | **Editable HTTP/Ollama checkpoints + resume hydration** | Persist compaction checkpoints in SQLite (`chat_compaction_checkpoints`). Users can expand a checkpoint divider in `ChatMessageItem.vue` and edit the summary if a key detail was dropped. On HTTP/Ollama session replay (and after app restart), `http-agentic` builds its prompt from `[system prompt, latest checkpoint summary, ...messages after checkpoint]`.                                                                                                                                                                                                                                                                                                                                                                                                                   |
| **CC7**  | **"Continue in fresh chat" handoff (same group)**       | One-click action from `ChatUsageHUD.vue`, chat header/context menu, or palette. Calls `hostCompletion` (with local Ollama fallback) to draft a structured handoff brief (_Goal, Decisions, Files Touched, Current State, Next Steps_), opens `ChatHandoffModal.vue` so the user can edit it before sending, then creates a new conversation in the **same `group_id`** (`setConversationGroup`) with `handoff_from_id` linked back to the predecessor. Works uniformly across _all_ brands (CLI, ACP, HTTP, Ollama).                                                                                                                                                                                                                                                                  |
| **CC8**  | **"Distill to Wiki" promotion**                         | Action on any chat (or compaction divider) to extract durable decisions/context into a new or existing `.kleron/wiki/` doc via `hostCompletion` + preview/confirm modal, turning ephemeral thread context into durable project memory.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| **CC9**  | **Usage-drop fallback detector**                        | For harnesses that compact silently without emitting a dedicated event, `useUsageStore.ingest` detects a sudden drop in `contextUsedTokens` (e.g., drop ≥ 35% and ≥ 15k tokens between consecutive turns on the same session) and synthesizes a `trigger: 'detected'` compaction divider + counter increment so the user still gets visibility.                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| **CC10** | **Error handling & diagnostics**                        | User-triggered actions (manual compact, handoff generation, distill to wiki) surface failures via `notifyError` (`src/renderer/src/utils/notifyError.ts`) with actionable remedies (Retry / Open settings). Add a `compaction` tag to `docs/DIAGNOSTICS.md` logging `conversationId`, `brand`, `trigger`, `preTokens`, `postTokens`, and `stage` in `data` (never interpolated into `msg`).                                                                                                                                                                                                                                                                                                                                                                                           |
| **CC11** | **Experience modes & settings**                         | Visibility (divider, HUD badge, drift nudge) is always on across all tiers (`lite`+). Manual `/compact`, HTTP/Ollama auto-compaction, Handoff, and Distill to Wiki ship with settings in `src/shared/settings/` and `minTier` declarations in `metadata.ts` (see §6.4).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| **CC12** | **Deferred: Pinned chat/group invariants**              | A persistent editable "Pinned brief" note per chat/group is explicitly deferred to a follow-up workstream after Handoff + Distill to Wiki have been validated in daily use.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |

---

## 3. Data Shapes, SQLite Migration & IPC Contract

### 3.1 Stream Event (`src/shared/streamEvents.ts`)

Add `'agent:compaction'` to `StreamEventType` and optional flat fields on `StreamEvent` (matching the existing flat interface convention):

```ts
export type CompactionPhase = 'started' | 'completed' | 'failed'
export type CompactionTrigger = 'auto' | 'manual' | 'detected'

// Added to StreamEvent interface:
compactionPhase?: CompactionPhase
compactionTrigger?: CompactionTrigger
compactionPreTokens?: number
compactionPostTokens?: number
compactionSummary?: string
compactionCheckpointId?: string
compactionError?: string
```

### 3.2 `message_parts` Payload (`src/shared/chat.ts`)

A `compaction-divider` is stored in the reply it interrupted, else on a `role: 'system'` message; a `handoff-link` always on a `role: 'system'` message (no changes to `messages` table columns):

```ts
export interface CompactionDividerPart {
  type: 'compaction-divider'
  /** Absent on rows saved before dividers could sit inside a reply. */
  id?: string
  /** When it happened, epoch ms. */
  at?: number
  trigger: CompactionTrigger
  preTokens?: number
  postTokens?: number
  /** Present when Kleron generated or received a summary (editable for HTTP/Ollama checkpoints). */
  summary?: string
  checkpointId?: string
  editable?: boolean
}

export interface HandoffLinkPart {
  type: 'handoff-link'
  direction: 'from' | 'to'
  conversationId: string
  conversationTitle: string
}
```

### 3.3 SQLite Migration (`src/main/services/migrations/sql/027_chat_compaction.sql` — or next available)

`conversations.handoff_from_id` (self-FK, `ON DELETE SET NULL`, indexed) already exists: WS65-1's `026_chat_spin_off_provenance.sql` adds it for element spin-offs, and `Conversation.handoffFromId` / `CreateConversationInput.handoffFromId` carry it. CC7 handoffs reuse that column and must not add it again.

```sql
CREATE TABLE IF NOT EXISTS chat_compaction_checkpoints (
  id TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  up_to_message_id TEXT NOT NULL,
  summary TEXT NOT NULL,
  trigger TEXT NOT NULL DEFAULT 'auto',
  pre_tokens INTEGER,
  post_tokens INTEGER,
  model TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_compaction_checkpoints_conv
  ON chat_compaction_checkpoints(conversation_id, created_at DESC);

ALTER TABLE conversations ADD COLUMN compaction_count INTEGER NOT NULL DEFAULT 0;
```

### 3.4 IPC Contract (`src/shared/ipc/contract.ts`, `src/preload/`)

| Channel                           | Args                                                                                                 | Returns                                                            | Purpose                                                                                                                                               |
| --------------------------------- | ---------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `chat:compact`                    | `{ projectPath, conversationId, focus?: string }`                                                    | `{ ok: boolean, checkpointId?: string, error?: string }`           | Runs manual compaction: forwards `/compact [focus]` to CLI/ACP or runs HTTP/Ollama checkpoint compaction.                                             |
| `chat:updateCompactionCheckpoint` | `{ projectPath, checkpointId, summary }`                                                             | `{ ok: boolean }`                                                  | Updates an HTTP/Ollama checkpoint's summary in SQLite and invalidates/updates the live `http-agentic` session's checkpoint cache.                     |
| `chat:prepareHandoff`             | `{ projectPath, conversationId, focus?: string }`                                                    | `{ brief: string, suggestedTitle: string, model?: string }`        | Generates an editable structured handoff brief via `hostCompletion` (with local Ollama + `plainDigest` fallback).                                     |
| `chat:createHandoff`              | `{ projectPath, sourceConversationId, title, brief, groupId?: string \| null, agentBrand?, model? }` | `{ conversationId: string }`                                       | Creates the new conversation in the same group, sets `handoff_from_id`, inserts `handoff-link` system rows on both chats, and seeds the initial turn. |
| `chat:distillToWiki`              | `{ projectPath, conversationId, checkpointId?, docSlug?, title? }`                                   | `{ draft: string, suggestedSlug: string, suggestedTitle: string }` | Generates a wiki-ready markdown draft from the conversation (or checkpoint); actual file write goes through the existing wiki create/update flow.     |

Extend `chat:createConversation` (`src/renderer/src/stores/chat/conversations.ts`) with an optional `groupId?: string | null` parameter so handoffs and grouped chats don't need a two-step IPC round-trip.

---

## 4. Harness Integration Matrix

| Brand / Adapter                                           | Native Compaction Signal                                                                                                                                                                        | Manual `/compact [focus]`                                                                                  | Fallback Detection                                       |
| --------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| **Claude** (`ClaudeStreamParser.ts`)                      | Verify live wire capture first, then handle `system` subtypes `status` (`status === 'compacting'` → `started`) and `compact_boundary` (`compact_metadata.trigger`, `pre_tokens` → `completed`). | Supported — forward `/compact` (or `/compact <focus>`) on the active stream session.                       | Not needed once native events are wired.                 |
| **Codex** (`CodexParserService.ts` / WS61-9)              | Align WS61-9 (`[[spec-codex-app-server]]`) directly onto `agent:compaction` so Codex shares the same event stream and HUD counter with no double-counting.                                      | Supported where Codex CLI / app-server exposes compact command.                                            | Usage-drop detector (CC9) until app-server lands.        |
| **Antigravity (ACP)** (`src/main/adapters/acp/events.ts`) | Check ACP `session_update` / `status` payloads; if none emitted, rely on CC9.                                                                                                                   | Supported — Antigravity advertises `/compact` via `available_commands_update` (`[[spike-agy-acp-probe]]`). | Usage-drop detector (CC9) via `usage_update.used`.       |
| **Kiro (ACP)** (`src/main/adapters/kiro/`)                | None known (`[[kiro-cli-acp-integration]]`).                                                                                                                                                    | Disabled (tooltip: _"Not supported by Kiro CLI"_).                                                         | Usage-drop detector (CC9) via `contextPercentUsed` drop. |
| **Cursor** (`CursorStreamParser.ts`)                      | None known.                                                                                                                                                                                     | Disabled unless CLI adds support.                                                                          | Usage-drop detector (CC9).                               |
| **HTTP-agentic** (Ollama, OpenRouter, Vercel AI Gateway)  | Emitted directly by Kleron's Stage 2 compactor (`started` → `completed` / `failed`) with exact `preTokens`, `postTokens`, `summary`, `checkpointId`.                                            | Supported — triggers Stage 1 + Stage 2 immediately with optional `focus` passed into the summary prompt.   | N/A (Kleron owns it).                                    |

---

## 5. HTTP & Local Ollama Compaction Pipeline

Lives in a focused module `src/main/adapters/http-agentic/compaction.ts`, called before each iteration in `src/main/adapters/http-agentic/session.ts` / `loop.ts`:

1. **Budget check:** Read `contextLimit` from `session.ts:531-534` (Ollama `numCtx` or `entry.contextLength` from `resolveModelCapabilities`). Estimate prompt tokens using the existing ~4 chars/token heuristic (`estimateTokens` extracted/shared from `src/shared/familiar/squadThread.ts:328`) calibrated against the last reported `turnInputTokens`.
2. **Stage 1 — Tool-Result Pruning (runs automatically when ≥ 60% of `contextLimit`):**
   - Non-destructive to SQLite; operates on the in-memory replay view (`buildReplayMessages`).
   - Keep the last `chat.compaction.httpKeepToolTurns` (default `4`) turns with full tool results.
   - Older `role: 'tool'` messages (and superseded `TOOL_IMAGES_PREFIX` user turns) above 500 chars are replaced with a compact stub: `[<tool_name> output pruned (N chars) — re-run tool if needed]`.
   - Never prunes user messages, assistant prose, or the most recent tool exchange.
3. **Stage 2 — Rolling Checkpoint Summary (runs when still ≥ `chat.compaction.httpTriggerRatio` of `contextLimit`, default `0.78`, or on manual `/compact`):**
   - Emit `agent:compaction` (`phase: 'started'`).
   - Select the foldable prefix: everything after the previous checkpoint up to the recency tail (keep newest ~25% of token budget or at least the last 2 user/assistant exchanges).
   - Build transcript (reusing `compactionTranscript` helper pattern) and call `hostCompletion` (`owner: 'detached:chat-compaction'`, `timeoutSeconds: 120`, scratch cwd):
     - For cloud HTTP models: route via `{ taskClass: 'writing', maxTier: 'cheap' }`.
     - For local Ollama models (or when cloud routing is unavailable/offline): pass `explicit` pointing at the active Ollama model (or `{ taskClass: 'writing', maxTier: 'local' }`) so local-only workflows compact without requiring cloud credentials.
   - Prompt requests a tight structured handoff: **Goal**, **Decisions & Constraints**, **Files & Symbols Touched**, **Open State / Next Steps** (plus user `focus` if provided).
   - Fallback on `hostCompletion` failure/null: deterministic `plainDigest` (preserving user prompts + file paths mentioned) so compaction never blocks a turn.
   - Persist row in `chat_compaction_checkpoints`, increment `conversations.compaction_count`, insert `compaction-divider` system message, emit `agent:compaction` (`phase: 'completed'`).
4. **Prompt Replay Construction:**
   - When `entry.history` is built (including on session resume after restart), load the latest checkpoint (if any) + messages after `up_to_message_id` from `ChatDatabase`, then apply Stage 1 pruning before sending to the provider.

---

## 6. UI Surfaces (Nuxt UI v4 First)

### 6.1 `ChatUsageHUD.vue`

- **Compaction badge:** When `compactionCount > 0`, show a compact `UBadge` (e.g. `1×`, muted neutral; amber at ≥ `driftWarningCount`) next to the `UProgress` context bar.
- **Context `UPopover`:** Clicking the context bar / badge opens a `UPopover` showing:
  - Exact `contextUsedTokens / contextLimit` (`pct%`) and compaction count (`Last compacted 4m ago · auto`).
  - Drift nudge `UAlert` (amber, subtle) when `compactionCount >= driftWarningCount` or `contextPct >= 80%`.
  - Action buttons (`UButton`, `size="xs"`):
    - **Compact now** (opens inline focus input or runs immediately; disabled with tooltip if brand unsupported).
    - **Continue in fresh chat** (opens `ChatHandoffModal`).
    - **Distill to Wiki** (opens wiki draft preview).

### 6.2 `ChatMessageItem.vue`

- **Live compacting pill:** While `compacting` is true for the conversation, render a subtle muted status row with spinner (`i-lucide-loader-2 animate-spin`) reading _"Compacting context…"_.
- **`compaction-divider` part branch:** Centered hairline divider with a `UCollapsible` pill:
  - Header: `Context compacted · 142k → 29k tokens · auto` (or `Context compacted (detected)` for CC9 fallback).
  - Expanded body (when `summary` is present): renders the summary in muted prose, plus an **Edit summary** `UButton` (for `editable: true` HTTP/Ollama checkpoints) that toggles a `UTextarea` + Save/Cancel calling `chat:updateCompactionCheckpoint`, and a **Save to Wiki** shortcut, which distills the chat up to the divider even when it sits inside a reply.
- **`handoff-link` part branch:** Compact clickable row (`Continued from <Previous Chat>` / `Continued in <New Chat>`) that switches to / focuses that conversation in the same group.

### 6.3 `ChatHandoffModal.vue`

- `UModal` triggered by **Continue in fresh chat**:
  - Loading state while `chat:prepareHandoff` runs via `hostCompletion` (with option to regenerate with a focus hint).
  - Editable `UInput` for the new chat title + `UTextarea` for the handoff brief.
  - Shows target group badge (defaults to the source chat's `group_id`, or ungrouped if none).
  - Primary `UButton`: **Start fresh chat** → calls `chat:createHandoff` and focuses the new chat.

### 6.4 Palette, Shortcuts, Settings & Experience Modes

**Command Palette & Shortcuts** (wired alongside each phase):

- `Chat: Compact Context` (composer `/compact [focus]` also triggers it)
- `Chat: Continue in Fresh Chat`
- `Chat: Distill Chat to Wiki`

**Settings (`src/shared/settings/types.ts`, `defaults.ts`, `metadata.ts` + `SettingsChat.vue`):**

| Key                                 | Type      | Default | `minTier` / `tier`                           | Description                                                                             |
| ----------------------------------- | --------- | ------- | -------------------------------------------- | --------------------------------------------------------------------------------------- |
| `chat.compaction.httpEnabled`       | `boolean` | `true`  | `{ min: 'lite' }`                            | Enable automatic tool pruning and checkpoint compaction for HTTP & local Ollama models. |
| `chat.compaction.httpTriggerRatio`  | `number`  | `0.78`  | `'ungated'` _(sub-setting of `httpEnabled`)_ | Context usage ratio (`0.5`–`0.95`) at which HTTP/Ollama checkpoint compaction runs.     |
| `chat.compaction.httpKeepToolTurns` | `number`  | `4`     | `'ungated'` _(sub-setting of `httpEnabled`)_ | Number of recent turns whose full tool outputs are preserved before pruning.            |
| `chat.compaction.driftWarningCount` | `number`  | `3`     | `'ungated'` _(HUD display threshold)_        | Number of compactions before showing the context-drift nudge in the HUD.                |

_Experience mode notes:_ All compaction visibility, manual `/compact`, HTTP/Ollama compaction, Handoff, and Distill to Wiki are `lite` (co-docking handoff chats side-by-side continues to follow `chat.allowMultipleChats` at `nimble`). Record these in `spec-experience-modes` §7.

---

## 7. Workstream & Card Cut (**WS62**, `ws62/integration`)

| Wave                                  | Card                                                   | Branch                                 | Scope                                                                                                                                                                                                                                                                                                                                                 |
| ------------------------------------- | ------------------------------------------------------ | -------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Wave 1 — Relay & Visibility**       | **WS62-1**                                             | `ws62/compaction-foundation`           | Verify live Claude CLI wire capture; add `agent:compaction` to `streamEvents.ts`; `CompactionDividerPart` & `HandoffLinkPart` in `chat.ts`; SQLite migration 027 (`chat_compaction_checkpoints`, `compaction_count`; `handoff_from_id` already exists from WS65-1); Claude `system/status` + `compact_boundary` parser; `compaction` diagnostics tag. |
| **Wave 1 — Relay & Visibility**       | **WS62-2** _(after WS62-1)_                            | `ws62/compaction-ui`                   | `useUsageStore` compaction state + usage-drop fallback (CC9); `compaction-divider` persistence & rendering + live compacting pill in `ChatMessageItem.vue`; HUD badge, popover details & drift nudge in `ChatUsageHUD.vue`; `chat.compaction.driftWarningCount` setting.                                                                              |
| **Wave 2 — User Control**             | **WS62-3** _(after WS62-1, WS62-2)_                    | `ws62/manual-compact`                  | `chat:compact` IPC + preload bridge; `/compact [focus]` forwarding for Claude, Codex, Antigravity; composer `/compact` interception, HUD trigger, and palette entry.                                                                                                                                                                                  |
| **Wave 2 — User Control**             | **WS62-4** _(after WS62-1, WS62-2, parallel with 3/5)_ | `ws62/chat-handoff`                    | `groupId` on `chat:createConversation`; `chat:prepareHandoff` (`hostCompletion` + Ollama/plainDigest fallback) & `chat:createHandoff`; `ChatHandoffModal.vue`; `handoff-link` rows; HUD, context menu & palette triggers.                                                                                                                             |
| **Wave 2 — User Control**             | **WS62-5** _(after WS62-2, parallel with 3/4)_         | `ws62/distill-to-wiki`                 | `chat:distillToWiki` (`hostCompletion` markdown extraction); preview/confirm modal wired to wiki create/update; HUD, divider & palette triggers.                                                                                                                                                                                                      |
| **Wave 3 — HTTP & Ollama Compaction** | **WS62-6** _(after WS62-1, WS62-2, WS62-3)_            | `ws62/http-ollama-compaction`          | Shared `estimateTokens`/transcript helpers; `src/main/adapters/http-agentic/compaction.ts` (Stage 1 tool-output pruning + Stage 2 checkpointing for both cloud HTTP & local Ollama + resume hydration); wire `chat:compact` & `chat:updateCompactionCheckpoint`; `chat.compaction.http*` settings + `SettingsChat.vue`.                               |
| **Wave 3 — HTTP & Ollama Compaction** | **WS62-7** _(after WS62-6)_                            | `ws62/checkpoint-edit-and-codex-align` | Inline editable summary on HTTP/Ollama `compaction-divider`; align Codex WS61-9 compaction notifications onto `agent:compaction` with zero double-counting.                                                                                                                                                                                           |
