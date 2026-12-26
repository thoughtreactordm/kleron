---
title: 'Spec: Seamless Mid-Chat Agent Switching & Handoff'
created: '2026-12-23T21:03:04.635Z'
updated: '2026-12-23T21:03:04.635Z'
---
**Status:** Draft · 2026-12-23 · Related to [[spec-chat-compaction]], [[spec-fresh-threaded-chats]], [[spec-codex-app-server]], [[spec-experience-modes]]

---

## 1. Why

Nothing in Kleron's data model locks a conversation to a single agent, and two partial handoff paths already exist:

- **HTTP providers** (Ollama, OpenRouter, Kimi, Vercel AI Gateway) are stateless and re-hydrate `entry.history` from SQLite (`chat.db`) starting at the latest compaction checkpoint (`src/main/adapters/http-agentic/session.ts`).
- **CLI & ACP agents** (Claude Code, Codex, Cursor, Kiro, Antigravity, Muse) fall back to `buildContextEnrichedPrompt` (`src/renderer/src/composables/useChatSend.ts`) when a fresh session starts without a resume ID, wrapping prior text turns in `<conversation_history>…</conversation_history>`.

Despite that plumbing, switching agents mid-chat currently feels discouraged and unreliable because of five concrete gaps:

1. **Misleading blocking modal.** `AgentSwitchWarningDialog.vue` (gated by `chat.warnOnAgentSwitch`, default `true`, in `Chat.vue:onAgentChange`) warns that *"the new agent won't have access to prior context"* — scaring users away from switching even when Kleron does inject text history.
2. **Text-only, lossy replay.** `chat:getMessages` (`ChatDatabase.ts:getMessagesByConversation`) already joins `message_parts`, yet `buildContextEnrichedPrompt` narrows the input to `Pick<ChatMessage, 'role' | 'content'>[]`. All structured parts — tool calls/results, file edits, diffs, plans, artifacts, images, and pinned context cards — are dropped, and tool-only turns degrade to `[tool calls only, no text reply]` (`src/renderer/src/utils/conversationHistory.ts`). The preamble also mislabels the switch as *"a previous session that was interrupted"*.
3. **A → B → A amnesia bug.** `session.sessionIds` stores one resumable session ID per brand (`resumeSessionFor` in `src/renderer/src/composables/useAgentConfig.ts`). On a switch **A → B → back to A**, Kleron finds A's cached session ID, resumes it, and skips context injection — so A wakes up at its last turn with zero knowledge of what B did in the meantime.
4. **Unbounded raw replay & dropped same-brand resumes.** Every fresh handoff reads the entire conversation from turn 1, ignoring `chat_compaction_checkpoints` (migration `027`) and target context limits. Meanwhile, `resumeSessionFor` requires exact `agent.id` equality (brand + model), so switching models within the same brand (e.g. Claude Opus → Sonnet) discards the native `--resume` session unnecessarily.
5. **Main-process teardown coupling.** `AgentSessionService.start()` (`src/main/services/AgentSessionService.ts`) overwrites `brandOf` without stopping a prior brand's live session, relying entirely on the renderer calling `endSession` beforehand.

**Scope vs. [[spec-chat-compaction]] CC7:** CC7 ("Continue in fresh chat") creates a *new* conversation in the same group with an editable brief (`handoff_from_id`). This spec covers **in-place mid-chat switching** — keeping the same conversation thread, timeline, workspace placement, and group while handing context seamlessly to another agent or model on the next turn. Both features complement each other and share the same structured brief generator.

---

## 2. Proposed Design Decisions

| ID | Decision | Details |
| --- | --- | --- |
| **AH1** | **Seamless switch by default** | Switching agent or model in the composer never interrupts the user with a warning dialog once handoff is active. `chat.warnOnAgentSwitch` defaults to `false` (kept as an opt-in power-user guard rather than deleted, with updated copy explaining that context carries over via Kleron handoff instead of native resume). |
| **AH2** | **Structured transcript handoff (`chatHandoff.ts`)** | Replace the renderer's text-only `buildContextEnrichedPrompt` with a single main-process builder (`src/main/services/chatHandoff.ts`) that reads `messages` + `message_parts` from `chat.db` starting after the latest `chat_compaction_checkpoints` row (if any). Serialize both prose and compact summaries of structured parts (tool calls & outcomes, edited files/diffs, active plan, artifact refs, pinned context/kanban cards, image descriptors) with explicit per-turn agent attribution (`agent="Claude Opus"`) and honest handoff framing. |
| **AH3** | **Hybrid verbatim + auto-brief budget** | Compounding context across multiple switches is supported directly. When the serialized handoff transcript fits within `chat.handoff.verbatimTokenBudget` (default `40_000` estimated tokens, capped at 60% of the target model's context window when known), inject it **verbatim** with zero extra LLM latency. When it exceeds the budget — or when `chat.handoff.mode === 'summary'` — condense older turns via `hostCompletion` (reusing the CC5/CC7 summarizer, with local Ollama and deterministic `plainDigest` fallbacks) while keeping the last `chat.handoff.keepRecentTurns` (default `4`) turns verbatim. |
| **AH4** | **Per-session watermarks & A → B → A delta catch-up** | Record `lastSyncedMessageId` per brand inside `conversations.session_ids` (key `<brand>SyncedMsgId`). When returning to a previously used agent (`A → B → A`) whose native session is still resumable, resume A's native session **and** prepend only the intervening delta turns (`messages` after `<brand>SyncedMsgId`) in `<intervening_turns>…</intervening_turns>`. If A's resume fails (`lostResume` or dead handshake), fall back cleanly to a full handoff (`AH2`/`AH3`). |
| **AH5** | **Same-brand cross-model native resume** | Add `resumeAcrossModels?: boolean` to `AdapterCapabilities` (`src/shared/adapters/types.ts`). When switching models within the same brand and `resumeAcrossModels` is `true` (and no intervening turns from another brand exist, or combined with `AH4` delta catch-up), reuse `sessionIds[brand]` with the new `--model` flag directly — zero context loss and zero replay overhead. Brands that cannot resume across models fall through to `AH2`/`AH3`. |
| **AH6** | **Unified CLI / ACP / HTTP fidelity** | `HttpAgenticSession.hydrate()` (`src/main/adapters/http-agentic/session.ts`) already hydrates from `chat.db` + latest checkpoint. Reuse `chatHandoff.ts`'s part-summary formatter during hydration for assistant messages produced by non-HTTP brands (which lack native OpenAI-style `tool_calls` message arrays), so switching `CLI → HTTP → CLI` preserves tool and artifact awareness in both directions. |
| **AH7** | **Non-destructive `handoff-divider` timeline part** | Record each executed switch as a `handoff-divider` part in `message_parts` (same non-destructive pattern as `CompactionDividerPart` in `src/shared/chat.ts`), persisted on a standalone `role: 'system'` row immediately before the turn that carries the handoff. Renders as a collapsible hairline divider (`Handed off to Codex · 12 turns carried over`) showing mode, token estimate, and an expandable preview of the exact context injected. |
| **AH8** | **Persist `brand` & `model` per message (Migration `032`)** | Add nullable `agent_brand` and `agent_model` columns to `messages` in `032_message_agent_identity.sql` (latest shipped migration is `031_unfinished_messages.sql`). Avoids fuzzy-matching `agent_label` when building attribution, computing watermarks, or deciding whether a prior turn belonged to the same brand after an app restart. |
| **AH9** | **Main-process session teardown invariant** | Harden `AgentSessionService.start()` (`src/main/services/AgentSessionService.ts`) so that if `brandOf.get(conversationId)` holds a different brand with a live session, main automatically stops that prior session before starting the new brand. Eliminates orphaned CLI processes even when a dispatch bypasses the renderer's `applyAgentSwitch`. |
| **AH10** | **Placement, permissions & FAFO invariants** | Switching agents never alters the conversation's pinned `cwd` or worktree (`spec-workspaces`) unless FAFO mode itself changed. Permission mode (`default`/`auto`/`plan`) re-syncs onto the newly started session via `syncPermissionMode` (or `buildEmulatedPlanPrompt` for emulated-plan brands). Effort resets to `null` only if the target model cannot accept it. |
| **AH11** | **Error handling & diagnostics** | If brief synthesis fails during a budget-exceeded handoff, degrade automatically to a truncated structured transcript (recent turns + `plainDigest` of older turns) and surface a non-blocking `notifyError` toast with **Retry** and **Open settings** actions — never block the user from sending. Add a `handoff` tag in `docs/DIAGNOSTICS.md` logging `conversationId`, `fromBrand`, `toBrand`, `mode`, `turnsIncluded`, `estimatedTokens`, and `checkpointUsed` in `data`. |
| **AH12** | **Settings, palette & Experience Modes** | Ship `chat.handoff.*` settings (`src/shared/settings/` + `SettingsChat.vue`), palette actions, and explicit `minTier` declarations in the same workstream (see §6.3). Seamless automatic handoff is on at `lite`; budget/mode tuning lives at `nimble`. |

---

## 3. Data Shapes, SQLite Migration & IPC Contract

### 3.1 Adapter Capability (`src/shared/adapters/types.ts`)

Add one optional boolean to `AdapterCapabilities`:

```ts
export interface AdapterCapabilities {
  // ...existing capabilities...
  /**
   * The brand can resume an existing session id under a different model id
   * (e.g. Claude `--resume <id> --model <new>`). Verified per CLI before enabling.
   */
  resumeAcrossModels?: boolean
}
```

Initial conservative defaults (each verified by a live CLI probe before flipping to `true`):
- `claude`: candidate `true` (`--resume <id> --model <new>`)
- `openai` (Codex App Server): verify whether `thread/resume` accepts a changed `model` parameter
- `antigravity` / `kiro` / `muse`: verify whether `session/load` + `setConfigOption('model', ...)` preserves context cleanly
- `cursor`: `false` until verified
- HTTP brands (`ollama`, `openrouter`, `kimi`, `vercel-gateway`): stateless re-hydration (`AH6`), so cross-model within the same brand already works natively via `chat.db`

### 3.2 `conversations.session_ids` Watermark Keys

No schema change on `conversations` is needed. `session_ids` already stores a JSON `Record<string, string>` (`src/renderer/src/stores/chat/types.ts`):

| Key | Existing / New | Meaning |
| --- | --- | --- |
| `<brand>` | Existing | Native resumable session ID for `<brand>` |
| `<brand>AgentId` | Existing | Exact catalog `agent.id` that last ran on `<brand>` |
| `<brand>Fork` | Existing | `'1'` when the next resume must fork instead of continue |
| `<brand>SyncedMsgId` | **New** | ID of the newest persisted message (`messages.id`) already present in `<brand>`'s native session |

**Watermark update rule:** Whenever a turn completes (or is stopped after user dispatch was accepted) on `<brand>`, update `<brand>SyncedMsgId` to the turn's persisted agent message ID (or the user message ID if no agent message was saved) and persist via existing `chat:updateConversation`.

### 3.3 SQLite Migration (`src/main/services/migrations/sql/032_message_agent_identity.sql`)

Follows `031_unfinished_messages.sql` (timestamps remain INTEGER epoch-ms elsewhere; these are nullable text identifiers):

```sql
-- Persist brand and model alongside agent_label so mid-chat handoff attribution
-- and cross-brand watermarks survive app restarts.
ALTER TABLE messages ADD COLUMN agent_brand TEXT;
ALTER TABLE messages ADD COLUMN agent_model TEXT;
```

Update `CreateMessageInput` (`src/shared/chatDb.ts`) and `ChatDatabase.ts` (`insertMessage` / `getMessagesByConversation` / `getMessagesPaged`) to round-trip `agentBrand` and `agentModel`. Legacy rows with `NULL` gracefully fall back to `agentLabel`.

### 3.4 Timeline Divider Part (`src/shared/chat.ts`)

Add `HandoffDividerPart` to the `ChatMessagePart` union, mirroring `CompactionDividerPart`:

```ts
export type HandoffDeliveryMode = 'verbatim' | 'delta' | 'summary' | 'native-model-switch'

export interface HandoffDividerPart {
  type: 'handoff-divider'
  fromAgentLabel: string
  fromBrand?: AgentBrand
  toAgentLabel: string
  toBrand?: AgentBrand
  mode: HandoffDeliveryMode
  /** Prior turns (or intervening turns, for `delta`) represented in the handoff. */
  turnsIncluded: number
  /** Estimated tokens of the injected handoff block (0 for `native-model-switch`). */
  estimatedTokens: number
  /** Whether a compaction checkpoint was used as the starting floor. */
  usedCheckpoint?: boolean
  /** Exact injected handoff text (or brief) for inspection in the collapsible UI. */
  payloadPreview?: string
  /** Set if brief summarization failed and Kleron fell back to truncated transcript. */
  degraded?: boolean
}
```

### 3.5 Shared Handoff Types & IPC Contract (`src/shared/chatHandoff.ts`, `src/shared/ipc/contract.ts`)

Moving payload construction into main avoids shipping full message + part trees over IPC to the renderer and ensures CLI, ACP, and HTTP share one formatter:

```ts
export type HandoffModeSetting = 'auto' | 'verbatim' | 'summary'

export interface BuildHandoffRequest {
  conversationId: string
  targetBrand: AgentBrand
  targetModel?: string
  targetAgentLabel: string
  /** Target model's context window in tokens, when known (used to clamp budget). */
  targetContextLimit?: number
  /**
   * When resuming a previously active session (`A → B → A`), pass its
   * `<brand>SyncedMsgId` to request a delta-only payload. Omit for a full handoff.
   */
  sinceMessageId?: string
  /** Exclude this message id and anything after it (the in-flight user turn). */
  excludeFromMessageId?: string
  /** Override the user's `chat.handoff.mode` setting for a preview or one-off send. */
  modeOverride?: HandoffModeSetting
}

export interface BuildHandoffResult {
  /** Empty string when there is nothing to inject (e.g. 0 prior/intervening turns). */
  prefix: string
  mode: Exclude<HandoffDeliveryMode, 'native-model-switch'>
  turnsIncluded: number
  estimatedTokens: number
  usedCheckpoint: boolean
  degraded?: boolean
  warning?: string
  /** From-agent attribution inferred from the last agent message before the switch. */
  fromAgentLabel?: string
  fromBrand?: AgentBrand
}
```

Add one IPC channel to `src/shared/ipc/contract.ts` (and expose in `src/preload/domains/chat.ts`):

- `'chat:buildHandoffContext'`: `(req: BuildHandoffRequest) => Promise<BuildHandoffResult>`

---

## 4. Structured Transcript Format & Condensation Rules

### 4.1 Message Selection & Filtering (`src/main/services/chatHandoff.ts`)

1. Read messages + parts via `getMessagesByConversation(projectPath, conversationId)`.
2. Drop any row with `unfinished = 1` (from migration `031`), stop-marker `system` rows, and everything from `excludeFromMessageId` (the current turn's user bubble + generating placeholder) onward.
3. **Delta mode (`sinceMessageId` present):** Slice strictly to messages *after* `sinceMessageId`. If no user/agent messages follow `sinceMessageId`, return `prefix: ''` (native resume needs no catch-up).
4. **Full mode (`sinceMessageId` absent):** Check `getLatestCompactionCheckpoint(projectPath, conversationId)`. If a checkpoint exists and its `upToMessageId` is found in the slice, start the payload with a `<compaction_summary>` block carrying `checkpoint.summary`, and include only messages *after* `upToMessageId` verbatim.

### 4.2 Part-Level Serialization

Each message renders its prose plus concise structural markers (keeping token cost bounded while preserving working memory):

| `ChatMessagePart` | Serialization in Handoff Transcript |
| --- | --- |
| `text` / `content` | Verbatim text (applying `agentContentForHistory` placeholder normalization). |
| `thinking` | **Omitted** by default (internal scratchpad, high token noise, cross-vendor reasoning leaks poorly). |
| `tool-use` + matching `tool-result` | Single compact line per call: `[tool: Edit src/foo.ts → ok]` or `[tool: Bash "npm test" → exit 1: <first 200 chars of error>]`. Read/grep/search calls collapse to `[tool: Read src/a.ts, src/b.ts]`. Never inline raw multi-KB stdout. |
| `diff-card` | `[diff: modified src/a.ts (+14/-3), src/b.ts (+2/-1)]` (file list + line deltas, not full patch text — the new agent can read current files directly on disk). |
| `plan` | Include the **most recent** plan's title and step statuses (`[x]`/`[ ]`) verbatim; older superseded plans collapse to one line. |
| `artifact` | `[artifact: <title> at .kleron/artifacts/<path>]` so the new agent can read it on demand. |
| `context-card` / `kanban-card` | `[pinned: <kind> <title/path>]` (plus card ID/status for kanban cards). |
| `image` | `[image attached: <filename or mime>, <dimensions if known>]` (binary base64 is never dumped into XML text). |
| `compaction-divider` / `handoff-divider` | Omitted from inside turns (checkpoints are already folded at the top; agent changes are shown via `<assistant agent="…">` attributes). |

### 4.3 Prompt Wire Formats

**Full handoff (fresh session on Agent B):**

```xml
<conversation_handoff from="Claude Opus" to="Codex" turns="12">
  <compaction_summary>
    ...only if a checkpoint existed...
  </compaction_summary>
  <transcript>
    <user>...</user>
    <assistant agent="Claude Opus">
      ...prose + compact [tool: ...] lines...
    </assistant>
    ...
  </transcript>
</conversation_handoff>

You are taking over this ongoing Kleron conversation from Claude Opus.
Continue naturally from the latest state of the workspace and transcript above without repeating completed work.

<current user prompt>
```

**Delta catch-up (`A → B → A`, native session resumed on Agent A):**

```xml
<intervening_turns agents="Codex" turns="3">
  <user>...</user>
  <assistant agent="Codex">...</assistant>
  ...
</intervening_turns>

While you were paused, the user continued this conversation with Codex (above).
Your earlier context in this session is still intact; incorporate these intervening turns and workspace changes, then respond to the message below.

<current user prompt>
```

### 4.4 Hybrid Token Budget & Summarization (`AH3`)

1. Estimate tokens with the shared estimator from `src/main/adapters/http-agentic/compaction.ts` (lifted into a shared helper if not already exported).
2. Compute `effectiveBudget`:
   - Start from `chat.handoff.verbatimTokenBudget` (default `40_000`).
   - If `targetContextLimit` is known, clamp to `Math.min(verbatimTokenBudget, Math.floor(targetContextLimit * 0.60))`.
3. Choose delivery mode:
   - **`verbatim`:** `mode === 'verbatim'` OR (`mode === 'auto'` AND `estimatedTokens <= effectiveBudget`). If `mode === 'verbatim'` exceeds 85% of `targetContextLimit`, trim oldest turns with a clear `[... N earlier turns omitted to fit model context ...]` marker rather than crashing the turn.
   - **`summary`:** `mode === 'summary'` OR (`mode === 'auto'` AND `estimatedTokens > effectiveBudget`). Split into `olderTurns` and `recentTurns` (last `chat.handoff.keepRecentTurns`, default `4`). Summarize `olderTurns` via `hostCompletion` into the structured brief format (_Goal, Decisions, Files Touched, Current State, Open Issues_), with local Ollama fallback and deterministic `plainDigest` final fallback. Wrap the brief in `<handoff_summary>…</handoff_summary>` followed by `recentTurns` verbatim.

---

## 5. Dispatch Matrix & Edge Cases

`streamSessionKickoff` (`src/renderer/src/composables/useChatSend.ts`) resolves every send through one deterministic decision table:

| Scenario | Native Resume? | Context Injected | Timeline Divider |
| --- | --- | --- | --- |
| **Normal next turn (same agent, alive)** | Already alive | None | None |
| **Same agent after restart/idle, no intervening turns** | Yes (`sessionIds[brand]`) | None (full fallback if `lostResume`) | None |
| **First switch A → B (CLI/ACP)** | No | `chat:buildHandoffContext` (full, verbatim or summary) | `handoff-divider` (`verbatim` / `summary`) |
| **First switch A → B (HTTP)** | Stateless SQLite hydrate (`AH6`) | Native `messages[]` hydrated from `chat.db` with part summaries | `handoff-divider` (`verbatim`) |
| **Return switch A → B → A (CLI/ACP, A resumable)** | Yes (`sessionIds[brandA]`) | `chat:buildHandoffContext({ sinceMessageId: A_synced })` (delta) | `handoff-divider` (`delta`) |
| **Return switch A → B → A (A's session expired/lost)** | Resume fails → fresh start | `chat:buildHandoffContext` (full) | `handoff-divider` (`verbatim` / `summary`) |
| **Same-brand model switch (`resumeAcrossModels: true`)** | Yes (`sessionIds[brand]` + new `--model`) | None (or delta if another brand intervened) | `handoff-divider` (`native-model-switch`) |
| **Same-brand model switch (`resumeAcrossModels: false`)** | No | `chat:buildHandoffContext` (full) | `handoff-divider` (`verbatim` / `summary`) |

### Edge Cases That Must Hold

- **Stop during handoff setup:** Extend `owedHistory` (`useChatSend.ts`) into `owedHandoff: Map<string, { sinceMessageId?: string }>` so if the user clicks Stop while the new CLI/worktree is starting (or if `claudeStreamSendUser` rejects), the next send still delivers the owed full or delta handoff and only clears the entry once `sent === true`.
- **Slash commands right after switching:** If the user switches agents and immediately runs `/compact` or `/review`:
  - `/compact` on a brand-new (unresumed) session keeps the existing guard (`useChatSend.ts:431–443`) — there is no native session to compact yet, and `owedHandoff` remains queued for the next real message.
  - `/review` (native Codex review) must keep the slash command first in the prompt; defer `owedHandoff` to the next non-slash turn (same pattern as `owedMoveNote`).
- **Compaction inside Agent A, then switch to Agent B:** If Agent A ran native `/compact` (Claude/Codex/Antigravity) which emitted `CompactionDividerPart` *without* an HTTP `chat_compaction_checkpoints` row, `chatHandoff.ts` still has the full persisted messages in `chat.db` and applies `AH3`'s budget/summary threshold automatically. If the divider *did* capture a `summary` (from CC1/CC5), `chatHandoff.ts` can treat that divider as a floor just like a checkpoint.
- **Unfinished messages & app crash:** Rows with `unfinished = 1` are skipped by `chatHandoff.ts`, and watermarks (`<brand>SyncedMsgId`) only advance on persisted finished turns, so a mid-turn crash never falsely marks a turn as synced.
- **One-shot (`useKickoff.ts`) path:** Keep the same `chat:buildHandoffContext` helper available for non-stream adapters (`multiTurn === 'prompt-replay'`) so there is never a second divergent transcript formatter.

---

## 6. UI Surfaces (Nuxt UI v4 First)

### 6.1 Composer & Switch Flow (`Chat.vue`, `AgentSelectorBar.vue`)

- **No blocking modal by default (`AH1`):** Selecting another agent or model in `AgentSelectorBar.vue` immediately calls `applyAgentSwitch(id)` (ending the old live session cleanly) without popping `AgentSwitchWarningDialog.vue` unless `chat.warnOnAgentSwitch` is explicitly enabled.
- **Subtle pending-handoff hint:** When the composer agent differs from the last agent that spoke in the thread (and the conversation has prior turns), show a compact muted chip/hint near the composer footer (e.g. `Handoff from Claude Opus ready` with a `UTooltip` explaining verbatim vs. delta vs. native model resume, and an optional click to preview the payload). Disappears automatically once the turn dispatches.

### 6.2 `HandoffDividerRow.vue` (`src/renderer/src/components/chat/HandoffDividerRow.vue`)

Mirrors `CompactionDividerRow.vue` for visual consistency (Nuxt UI v4 primitives, theme tokens only):

- Centered hairline divider with a `UCollapsible` trigger pill:
  - Full verbatim: `Handed off from Claude Opus → Codex · 12 turns (~6.4k tokens)`
  - Delta return: `Resumed Claude Opus · caught up on 3 turns from Codex (~1.8k tokens)`
  - Auto-brief: `Handed off from Claude Opus → Codex · summarized 28 turns + 4 recent`
  - Native model switch: `Switched Claude Opus → Claude Sonnet · native session kept`
- Expanded body (when `payloadPreview` is present): muted monospace/prose preview of the exact handoff context delivered to the new agent, plus a subtle `UBadge` (`degraded`) if brief synthesis fell back.

### 6.3 Palette, Shortcuts, Settings & Experience Modes

**Command Palette:**
- `Chat: Preview Next Handoff Context` — opens a lightweight `UModal` showing what `chat:buildHandoffContext` would inject if you switched/sent right now (useful for debugging and transparency).

**Settings (`src/shared/settings/types.ts`, `defaults.ts`, `metadata.ts` + `SettingsChat.vue`):**

| Key | Type | Default | `tier` | Description |
| --- | --- | --- | --- | --- |
| `chat.handoff.enabled` | `boolean` | `true` | `{ min: 'lite' }` | Automatically carry conversation context when switching agents mid-chat. |
| `chat.handoff.mode` | `'auto' \| 'verbatim' \| 'summary'` | `'auto'` | `{ values: { lite: 'auto' } }` | How context is carried on switch: `auto` sends verbatim under budget and summarizes above it. |
| `chat.handoff.verbatimTokenBudget` | `number` | `40000` | `'ungated'` _(sub-setting of `chat.handoff.enabled`)_ | Max estimated tokens to inject verbatim before switching to a summarized brief + recent tail. |
| `chat.handoff.keepRecentTurns` | `number` | `4` | `'ungated'` _(sub-setting of `chat.handoff.enabled`)_ | Number of most recent turns kept verbatim when a handoff is summarized. |
| `chat.warnOnAgentSwitch` | `boolean` | `false` _(was `true`)_ | `'ungated'` _(existing key)_ | Show a confirmation dialog before switching agents in an active chat. |

_Experience modes:_ Seamless mid-chat handoff (`chat.handoff.enabled`) and `HandoffDividerRow.vue` are available from `lite` onward so every user gets predictable agent switching. Mode/budget tuning controls sit under an advanced/collapsible row in `SettingsChat.vue`. Record the tier calls in `spec-experience-modes`.

---

## 7. Open Questions to Lock Before Cutting Cards

1. **Same-brand `--resume` + `--model` verification:** Before enabling `resumeAcrossModels: true` on Claude, Codex App Server, or ACP adapters, run a quick live probe per CLI confirming the resumed session genuinely answers on the new model without dropping history or erroring.
2. **Default `chat.warnOnAgentSwitch` behavior:** Should existing users who never touched `chat.warnOnAgentSwitch` automatically inherit the new `false` default (since it wasn't explicitly overridden in their saved settings file), or should we remove the dialog altogether? _(Recommended: keep the setting with default `false` so users who want an explicit confirmation gate can still opt in.)_
3. **Default verbatim token budget (`40_000` vs. `60_000`):** `40k` tokens keeps handoffs fast and comfortable even for 64k–128k local/smaller models while covering 90% of typical coding chats verbatim. Confirm whether you want a higher ceiling (e.g. `60k`–`80k`) since context compounding is acceptable.
4. **Thinking blocks:** Spec excludes `thinking` parts from handoff transcripts by default to avoid token bloat and cross-vendor reasoning leakage. Confirm no opt-in toggle is needed for v1.

---

## 8. Proposed Workstream & Card Cut

Ready to cut once §7 is locked (incremental waves with zero file-overlap hazards across parallel cards):

| Wave | Card | Proposed Branch | Scope |
| --- | --- | --- | --- |
| **Wave 1 — Foundation** | **Card 1** | `<ws>/handoff-schema-and-teardown` | Migration `032_message_agent_identity.sql` (`agent_brand`, `agent_model`); update `ChatDatabase.ts` & `src/shared/chatDb.ts`; add `HandoffDividerPart` to `src/shared/chat.ts`, `resumeAcrossModels` to `src/shared/adapters/types.ts`, and `src/shared/chatHandoff.ts`; harden `AgentSessionService.start()` cross-brand teardown (`AH9`); add `handoff` diagnostics tag to `docs/DIAGNOSTICS.md`. |
| **Wave 1 — Core Builder** | **Card 2** _(after Card 1)_ | `<ws>/handoff-context-builder` | Implement `src/main/services/chatHandoff.ts` (checkpoint floor, part-aware serialization, verbatim vs. hybrid `hostCompletion`/Ollama/`plainDigest` summary, delta slicing); register `chat:buildHandoffContext` IPC + preload bridge; reuse part-summary helper in `HttpAgenticSession.hydrate()` (`AH6`); unit tests covering all part types, checkpoints, budgets, and degradation. |
| **Wave 2 — Send & Watermarks** | **Card 3** _(after Card 2)_ | `<ws>/handoff-send-and-watermarks` | Persist `<brand>SyncedMsgId` watermarks in `stores/chat/turns.ts`; update `resumeSessionFor` for `resumeAcrossModels` (`AH5`); wire `useChatSend.ts` (`streamSessionKickoff` + `owedHandoff` + `handoff-divider` persistence) and `useKickoff.ts`; replace `buildContextEnrichedPrompt`; unit tests for A→B, A→B→A delta, lost-resume fallback, Stop-during-spawn, and slash-command deferral. |
| **Wave 2 — UI & Settings** | **Card 4** _(after Card 1, parallel with Card 3)_ | `<ws>/handoff-ui-and-settings` | Add `chat.handoff.*` settings + flip `chat.warnOnAgentSwitch` default to `false` (`types.ts`, `defaults.ts`, `metadata.ts`, `SettingsChat.vue`, `modes.test.ts`); update `AgentSwitchWarningDialog.vue` copy; build `HandoffDividerRow.vue` and wire into `ChatMessageItem.vue`; add pending-handoff composer hint and `Chat: Preview Next Handoff Context` palette entry. |
| **Wave 3 — CLI Probes & E2E** | **Card 5** _(after Cards 3 & 4)_ | `<ws>/handoff-cli-probes` | Live verification spike for `resumeAcrossModels` on Claude, Codex App Server, Kiro, and Antigravity; enable verified flags in `src/shared/adapters/*.ts`; update `spec-experience-modes` tier table; end-to-end verification across Claude ↔ Codex ↔ Antigravity ↔ Ollama switches. |
