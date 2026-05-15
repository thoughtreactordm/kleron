<orchestration milestone="MX-cli-transport" status="scoping" created="2026-05-15">

# MX — CLI Transport Migration

Sibling milestone to M3. Reactive to Anthropic's June 15 Agent SDK billing changes. Migrates Claude chat (and autostart) from one-shot `claude -p` invocations to persistent `--input-format stream-json` sessions, while leaving all other agent harnesses (Codex, Cursor, Gemini, Pi, Ollama) on their current code paths.

<schema>

## Tag vocabulary

This doc uses XML tags for semantically structured regions. Prose inside tags is plain markdown. Tags and attributes:

- `<context>` — Background / framing. No attributes.
- `<decision id="..." status="confirmed|open|revisit">` — A decision made (or deferred) during scoping. `id` is stable; reference from cards.
- `<workstream id="A|B|C|..." name="...">` — A grouping of cards. Cards within a workstream typically share a theme; dependencies cross workstreams freely.
- `<card id="A1|B2|..." status="ready|blocked|draft" depends-on="csv-of-ids" risk="low|medium|high|critical">` — A specable unit of work. `depends-on` is a CSV of other card ids. Empty depends-on means no prerequisites within this milestone.
- `<scope>` — What's in scope for this card. Markdown body.
- `<files>` — Key file paths the card touches. Bulleted markdown list with `path — what changes`.
- `<regression-guard>` — Explicit "this must still work" checks for the card. Bulleted markdown list.
- `<open-question>` — Unresolved before the card can be cut. Markdown body.
- `<risk id="R1|R2|...">` — Cross-cutting risk tracked at the milestone level.
- `<out-of-scope>` — Explicit non-goals. Bulleted markdown list.
</schema>

<context>

## Why this milestone exists

Anthropic's June 15 billing change ([support article](https://support.claude.com/en/articles/15036540-use-the-claude-agent-sdk-with-your-claude-plan)) splits Agent SDK usage (`claude -p` and SDK invocations) into a separate monthly credit pool ($20 Pro / $100 Max 5x / $200 Max 20x) distinct from the interactive Claude Code limits (5-hour / weekly).

AllUrBase's chat flow currently spawns a fresh `claude -p --verbose --output-format stream-json --dangerously-skip-permissions` process per user message — fundamentally an Agent SDK pattern despite being driven interactively from our UI. The premise of this milestone is that **persistent stream-json sessions (no `-p`)** will be classified as interactive usage, restoring our access to the standard Claude Code limits.

**Premise is not yet confirmed by Anthropic.** A support ticket (P0 below) requests classification. Migration proceeds in parallel with the answer; if classification turns out to be "still Agent SDK," we lose the cost win but retain the architectural wins (persistent sessions, structured interventions, better cold-start replay). The settings flag `chat.claudeStreamInput` lets us flip back to `-p` post-hoc.

**Empirical validation** of the persistent stream-json mechanism was completed during scoping — two user turns on the same stdin pipe produced two responses sharing the same `session_id`, confirming the protocol works.
</context>

<context>

## Codebase findings (load-bearing)

Findings from the deep dive that shape this plan:

- **Single command builder** at `src/renderer/src/composables/useKickoff.ts:88` produces every Claude CLI invocation. No scattered `spawn('claude')` sites. Migration has one branch point.
- **Hardcoded headless template** at `src/renderer/src/composables/useAgentConfig.ts:18` — `-p --verbose --output-format stream-json --dangerously-skip-permissions`. Same template for every Claude invocation today.
- **MCQ and diff cards are post-hoc, renderer-side** (`chat.ts:1028`, `chat.ts:794`). Independent of CLI protocol. Out of scope for transport migration.
- **`conversations.sessionIds` column exists but is never written.** Session-resume continuity is in-memory only; dies on app restart. Fixing this is foundational (card A3).
- **AgentParser cost-accumulation bug** (`StreamParserService.ts:252`): `input_tokens` is overwritten by each `result` event. Latent in one-shot mode, surfaces immediately in persistent mode (card A1).
- **`baselineSha` is per-tab**, captured once (`useKickoff.ts:307`). In persistent mode this would accumulate diffs across turns — needs per-message baseline (card A2).
- **Other harnesses are fully isolated** via the brand gate in `useAgentConfig.ts`. No shared code is rewritten for them.
</context>

<context>

## Stream-json protocol nuances (from CLI spike)

- `--input-format` and `--output-format` help text says "(only works with --print)" — **misleading**. Piped stdin auto-enables print-mode semantics; both flags work without `-p` so long as stdin is piped.
- Each turn emits its own `system/init` and `result` envelope. Parser must treat these as turn-scoped in persistent mode, not session-scoped.
- `cache_miss_reason: tools_changed` was observed between turns — mid-session MCP / settings / skill changes torch the prompt cache. Accept this; document; don't add `--bare` (blocks future MCP work).
- `rate_limit_event` (with `"five_hour"` window) is delivered in the output stream. Free observability win.
- `--remote-control` is interactive-only (fails on piped stdin) — not a viable transport.
- `claude agents` subcommand is `not available in this environment` for us — Cloud Agents path is closed for now.
- `--brief` flag enables `SendUserMessage` (agent → user) — interesting for future structured interventions, not in scope here.
</context>

## Confirmed decisions

<decision id="D1" status="confirmed">
**Inline MCQ via MCP tools** — out of scope.
Transport-only migration. Existing post-hoc MCQ injection (`injectMCQPart` at `chat.ts:1028`) is preserved and must not regress. Inline MCQ via custom MCP tools is a future investment, gated on this milestone shipping cleanly.
</decision>

<decision id="D2" status="confirmed">
**Retry strategy: kill + respawn + replay.**
Acceptable as v1 behavior. Must not regress retry for non-Claude agents (they don't enter this code path). User-visible "rebuilding context" copy appears only on the slow-path fallback (full replay), not the fast path (`--resume`).
</decision>

<decision id="D3" status="confirmed">
**SQLite is source of truth for replay; `--resume` is the fast-path fallback.**
On cold start / reattach / retry, attempt `--resume <sessionId>` from `conversations.sessionIds.claude` first. On failure, fall back to full replay of user turns from SQLite.
</decision>

<decision id="D4" status="confirmed">
**Autostart migrates onto the same transport.**
Cloud Agents / routine offerings are deferred. Spec autostart sends the spec prompt as the first stream-json user message on a persistent session; the session stays alive afterward for follow-up chat. Confirm-mode (interactive PTY) is unchanged.
</decision>

<decision id="D5" status="confirmed">
**Sibling milestone, not folded into M3.**
M3 (Upgraded Chat) continues on its own track. MX is reactive to external billing changes and ships independently. The two are compatible — A3 (persist sessionIds) and E1 (cold-start replay) overlap conceptually with M3's persistence work, but the code paths are distinct.
</decision>

<decision id="D6" status="confirmed">
**Persistent session has a configurable idle timeout.**
Setting: `chat.claudeSessionIdleTimeoutMinutes`, default `30`, `0` = never. Timer resets on every `sendUser` / `result`. On timeout, `claudeStream:end` fires gracefully; next user turn attempts `--resume`. Idle-timeout and app-restart use the same reattach path.
</decision>

<decision id="D7" status="confirmed">
**Keep `--dangerously-skip-permissions` for Phase A.**
No permission-prompt UI is built in this milestone. Building one is meaningful work and is deferred to a future structured-intervention initiative.
</decision>

<decision id="D8" status="confirmed">
**Do not adopt `--bare`.**
Locks the tool surface (no MCP, no agents) — incompatible with the future inline-MCQ-via-MCP direction. We accept the `tools_changed` cache-bust cost.
</decision>

<decision id="D9" status="confirmed">
**Other harnesses (Codex / Cursor / Gemini / Pi / Ollama) remain on current code paths.**
Migration is gated on `agent.brand === 'claude' && settings.chat.claudeStreamInput`. All other brands' chat, kickoff, retry, parser, and IPC flows are untouched.
</decision>

## Out of scope

<out-of-scope>
- Inline MCQ via MCP tools (deferred to future milestone)
- Permission-prompt UI (kept `--dangerously-skip-permissions`)
- Cloud Agents migration for autostart (deferred)
- `--bare` mode (incompatible with future MCP direction)
- Changes to non-Claude harnesses (Codex / Cursor / Gemini / Pi / Ollama)
- Changes to confirm-mode (interactive PTY) flow
- M3 features (SQLite chat persistence at large, multi-chat UI, diff cards beyond per-message baseline, etc.) — overlap is acknowledged but tracked separately
- Renderer-side parsing changes for MCQ extraction or diff cards (post-hoc behavior preserved)
</out-of-scope>

## Cross-cutting risks

<risk id="R1">
**Billing premise unverified.** Anthropic has not confirmed whether persistent stream-json (no `-p`) sessions count toward the Agent SDK credit pool or interactive limits. Mitigated by P0 ticket and by shipping the `chat.claudeStreamInput` settings flag (card A4) so we can flip back to `-p` without a redeploy.
</risk>

<risk id="R2">
**Retry replay cost unknown.** Full replay re-pays prefill for every prior user turn. `--resume` is the fast path but CLI session retention duration is unknown (spike in card D2 will measure). Long conversations with stale sessions could surprise users with replay latency and cost.
</risk>

<risk id="R3">
**Cache invalidation between turns.** `tools_changed` cache misses (observed in spike) silently raise per-turn cost. MCP server changes, settings edits, and skill file changes between turns all trigger this. Surface via cost HUD (card F2); user education only.
</risk>

<risk id="R4">
**Parser lifecycle assumptions are pervasive.** `system/init` and `result` are treated as session-scoped throughout the codebase. Card B4 changes this for stream sessions only, but verifying no one-shot regressions requires careful snapshot testing.
</risk>

<risk id="R5">
**Process / turn / tab identity untangling.** `activeTerminalId` currently conflates "tab streaming a turn" with "tab bound to a conversation." Card B5 introduces a separation that must not break the existing one-shot model.
</risk>

---

## Pre-flight

<card id="P0" status="ready" depends-on="" risk="critical">

**File Anthropic support ticket on billing classification.**

Confirm whether persistent `claude --input-format stream-json --output-format stream-json` (no `-p`) is classified as Agent SDK usage or interactive Claude Code usage post-June 15.

<scope>
- File ticket via Anthropic support form / email
- Reference current plan tier
- Capture answer in this orchestration doc as `<decision id="D10">`
- No code work
</scope>

<regression-guard>
- N/A — administrative card
</regression-guard>

<open-question>
- Response SLA unknown. Migration proceeds in parallel; do not block other cards on this.
</open-question>
</card>

---

## Workstream A — Foundation

No behavior change. Lands first. Each card is independent.

<workstream id="A" name="Foundation">

<card id="A1" status="ready" depends-on="" risk="low">

**Per-turn cost accounting in `AgentParser`.**

Fix the latent bug at `StreamParserService.ts:252` where `input_tokens` is overwritten by each `result` event. Switch to per-turn accumulators + session-wide running totals. Invisible in one-shot today; surfaces immediately in persistent mode.

<scope>
- Introduce per-turn `inputTokens` / `outputTokens` / `cacheCreate` / `cacheRead` accumulators
- Maintain session-wide running totals alongside per-turn values
- Emit both in cost events so the HUD can display turn-cost vs session-cost
- Ensure one-shot mode produces identical aggregate values to current behavior
</scope>

<files>
- `src/main/services/StreamParserService.ts` — `AgentParser` class around line 252; `result` handler around line 365
</files>

<regression-guard>
- One-shot Claude turn produces identical cost values to today (snapshot test)
- One-shot Codex / Cursor / Gemini / Pi turns produce identical cost values to today
- Cost HUD continues to render correctly with no schema changes (or, if schema changes, HUD updated in same PR)
</regression-guard>
</card>

<card id="A2" status="ready" depends-on="" risk="low">

**Per-message baseline SHA for diff cards.**

Move `baselineSha` capture from tab-level to message-level. Currently captured once per spawn (`useKickoff.ts:307`); in persistent mode this would accumulate diffs across turns.

<scope>
- Capture `git rev-parse HEAD` on every user submit (cheap)
- Store baseline on the user message, not the tab
- Update `injectDiffCard` (`chat.ts:794`) to read baseline from the originating message
- Tab-level baseline field can be removed or repurposed once unused
</scope>

<files>
- `src/renderer/src/composables/useKickoff.ts` — baseline capture site (~line 307)
- `src/renderer/src/stores/chat.ts` — `injectDiffCard` (~line 794), message shape
- Whatever DB schema / types currently hold the tab baseline
</files>

<regression-guard>
- One-shot Claude diff cards render correctly
- One-shot Codex / Cursor / Gemini / Pi diff cards render correctly
- Diff cards across multiple sequential one-shot turns in the same tab still show per-turn changes (not cumulative)
</regression-guard>
</card>

<card id="A3" status="ready" depends-on="" risk="low">

**Persist Claude `sessionIds` to SQLite.**

The `conversations.sessionIds` column exists but is never written. Wire it.

<scope>
- On every `system/init` event from a Claude session, write `{claude: <session_id>}` to the conversation row
- Load `sessionIds` in `switchConversation`
- No replay logic yet — that's E1
- No new code paths consume this value yet — A3 is pure persistence
</scope>

<files>
- `src/renderer/src/stores/chat.ts` — `system/init` event handling, `switchConversation`
- DB write site / migration if needed
</files>

<regression-guard>
- Existing in-memory `claudeSessionId` continuity within a single app session works unchanged
- `--resume` still functions on subsequent turns within the same session
- Other agents' session handling (if any) is untouched
</regression-guard>
</card>

<card id="A4" status="ready" depends-on="" risk="low">

**Settings flag `chat.claudeStreamInput`.**

Add the feature flag. Default value chosen at cutover.

<scope>
- Add `chat.claudeStreamInput: boolean` to `src/shared/settings/schema.ts`
- Surface in `src/renderer/src/views/Settings.vue` per project convention (computed getter/setter, template control, description)
- Add `chat.claudeSessionIdleTimeoutMinutes: number` here too (default 30) per D6 — same surface area
- Reading the flag is the only behavior; nothing branches on it in A4
- Default `false` until billing premise (P0) confirmed; flip to `true` at cutover via release
</scope>

<files>
- `src/shared/settings/schema.ts`
- `src/renderer/src/views/Settings.vue`
</files>

<regression-guard>
- Settings UI renders without error
- Existing settings unaffected
</regression-guard>
</card>
</workstream>

---

## Workstream B — Core transport

The actual migration. Strict dependency chain.

<workstream id="B" name="Core transport">

<card id="B1" status="ready" depends-on="A4" risk="low">

**Add `supportsStreamInput` capability and stream-json flag set.**

Define the new flag set in agent config. Nothing branches on it yet.

<scope>
- Add `streamInputFlags` to `CLAUDE_BASE` in `useAgentConfig.ts`: `--verbose --input-format stream-json --output-format stream-json --dangerously-skip-permissions`
- Add `supportsStreamInput: true` to the Claude agent entry only
- All other agents: `supportsStreamInput` undefined / false
- `headlessFlags` (the `-p` template) is preserved for fallback and for autostart-without-flag
</scope>

<files>
- `src/renderer/src/composables/useAgentConfig.ts` — `CLAUDE_BASE` definition (~line 18, line 53–63)
</files>

<regression-guard>
- All existing one-shot invocations unchanged (no branch yet reads the new flags)
- Codex / Cursor / Gemini / Pi configurations unchanged
</regression-guard>
</card>

<card id="B2" status="ready" depends-on="B1" risk="medium">

**`ClaudeStreamSession` main-process service.**

New service that owns long-lived Claude processes.

<scope>
Create `src/main/services/ClaudeStreamSession.ts`. Registry keyed by `conversationId`. Public API:

- `start({conversationId, cwd, model, effort, resumeSessionId?})` — spawn `claude` with `streamInputFlags`, attach `StreamParserService`
- `sendUser(conversationId, text)` — write `{"type":"user","message":{role:"user",content:text}}\n` to stdin
- `interrupt(conversationId)` — SIGINT to process; does NOT kill
- `stop(conversationId)` — graceful shutdown, drain stdout
- `isAlive(conversationId)` — boolean
- `getSessionId(conversationId)` — last-seen session_id from init events

Emits events via existing `terminal:event` IPC channel keyed by synthetic `terminalId` so renderer transport is unchanged downstream of the parser.

Idle timer per session (reset on `sendUser` and on `result`); on `chat.claudeSessionIdleTimeoutMinutes` elapsed, calls `stop` and broadcasts an idle-end event.

</scope>

<files>
- `src/main/services/ClaudeStreamSession.ts` (new)
- Registry init wherever other services are registered in main
</files>

<regression-guard>
- PTY registry and existing terminal services are not modified
- Other agents' spawn paths are not touched
</regression-guard>

<open-question>
- Confirm synthetic `terminalId` strategy doesn't collide with PTY-assigned IDs. Probably prefix with `stream:`.
</open-question>
</card>

<card id="B3" status="ready" depends-on="B2" risk="medium">

**IPC surface for stream sessions.**

Wire main-process service to renderer via preload bridge.

<scope>
New IPC handlers in `src/main/index.ts`:
- `claudeStream:start(conversationId, opts)`
- `claudeStream:sendUser(conversationId, text)`
- `claudeStream:interrupt(conversationId)`
- `claudeStream:end(conversationId)`
- `claudeStream:isAlive(conversationId)`

Preload bridge in `src/preload/index.ts`. Do NOT generalize `terminal:input` — keep PTY semantics separate.

Outbound events ride the existing `terminal:event` channel with synthetic `terminalId` from B2.
</scope>

<files>
- `src/main/index.ts` — new handlers
- `src/preload/index.ts` — bridge
- Renderer type declarations for the bridge
</files>

<regression-guard>
- Existing `terminal:*` IPCs unchanged
- Other brands' kickoff IPC paths unchanged
</regression-guard>
</card>

<card id="B4" status="ready" depends-on="B2" risk="high">

**Parser: turn vs session lifecycle.**

`StreamParserService` currently treats `system/init` as session-start and `result` as session-end. In persistent mode each is per-turn. Decouple.

<scope>
- Introduce per-parser-instance state: `transportMode: 'one-shot' | 'stream-session'`
- In `stream-session` mode:
  - `system/init`: emit new `turn:start` event (parser-internal); update `sessionId`; do NOT trigger "agent started" lifecycle
  - `result`: emit `turn:end` event with per-turn cost (paired with A1); do NOT trigger `agent:complete` / process-death cleanup
  - `extractHandoff()`: scope event window to current turn, not full ring buffer
- In `one-shot` mode: behavior is identical to today
- Emit `agent:complete` / `agent:exit` only on actual process exit in stream-session mode
- Renderer `completeAgentMessage` should hook on `turn:end` (or an equivalent renderer-side event) in stream mode
</scope>

<files>
- `src/main/services/StreamParserService.ts` — `AgentParser` class, `system/init` handler, `result` handler (~line 357–417)
- `src/renderer/src/stores/chat.ts` — wherever `agent:complete` is consumed for message completion
</files>

<regression-guard>
- One-shot Claude / Codex / Cursor / Gemini / Pi all emit identical event sequences to today (snapshot test for at least Claude and one other)
- `extractHandoff` results unchanged for one-shot turns
- `agent:complete` still fires correctly at end of one-shot turns
</regression-guard>
</card>

<card id="B5" status="ready" depends-on="B4" risk="high">

**Chat store: persistent terminal binding.**

Separate "tab streaming a turn" from "tab bound to a conversation."

<scope>
- Introduce `streamingTurnTerminalId` (per-turn, may be null) distinct from the conversation's persistent terminal binding
- On `switchConversation`, for Claude conversations with stream input enabled: call `claudeStream:isAlive(conversationId)` and reattach rather than spawning new
- Stop nulling `chatSession.value` on switch for active stream conversations (line ~616 in `chat.ts`)
- For other brands and one-shot Claude: behavior unchanged
- `backgroundTerminals` / `backgroundStates` composition: persistent Claude session is treated as a permanent background terminal for its conversation
</scope>

<files>
- `src/renderer/src/stores/chat.ts` — `activeTerminalId` (~line 69), `backgroundTerminals` (~line 75–82), `switchConversation` (~line 577, 616)
</files>

<regression-guard>
- Switching between two Codex conversations works unchanged
- Switching between two Claude conversations with flag OFF works unchanged
- Switching between two Claude conversations with flag ON keeps both processes alive without cross-talk
- Closing a tab properly tears down its stream session (no zombie processes)
</regression-guard>
</card>

<card id="B6" status="ready" depends-on="B3,B5" risk="medium">

**`useKickoff.ts` branch point.**

The single `if`. This is the card where the new transport goes live.

<scope>
At the top of the kickoff path:

```
if (agent.brand === 'claude' && settings.chat.claudeStreamInput) {
  // Stream-json path:
  //  - if claudeStream:isAlive(conversationId) → sendUser(text)
  //  - else → claudeStream:start({...}) then sendUser(text)
  //  - no XML wrap, no -p, no --resume here (handled in E1 inside start)
  //  - no per-turn baseline capture here — that's A2's message-level concern
} else {
  // Existing path — verbatim, untouched
}
```

Branch does NOT gate on `source` — autostart enters this branch too (per D4). Confirm-mode kickoff bypasses this entire function and is unaffected.

</scope>

<files>
- `src/renderer/src/composables/useKickoff.ts` — kickoff entry, `buildCommandParts()` (~line 88–217), `buildMultiTurnPrompt()` (~line 17, becomes unused for stream path but kept for one-shot fallback)
</files>

<regression-guard>
- Flag OFF: Claude chat behaves identically to today
- Flag ON, Codex chat: behaves identically to today
- Flag ON, Cursor chat: behaves identically to today
- Flag ON, Gemini chat: behaves identically to today
- Flag ON, Pi chat: behaves identically to today
- Flag ON, Ollama chat: behaves identically to today
- Flag ON, Claude chat: new persistent path; first turn spawns, subsequent turns reuse
- Confirm-mode (interactive PTY) for any brand: unchanged regardless of flag
</regression-guard>
</card>
</workstream>

---

## Workstream C — Autostart on the new transport

<workstream id="C" name="Autostart">

<card id="C1" status="ready" depends-on="B6" risk="medium">

**Autostart spec → first stream-json turn.**

Migrate the spec autostart flow onto persistent sessions when the flag is on.

<scope>
- Detect autostart source in kickoff
- For Claude + flag ON: spawn persistent session via `claudeStream:start`, send the assembled spec prompt as the first `sendUser` payload
- Session stays alive after first `result` (subject to idle timeout) — user can continue chatting in the same conversation
- For Claude + flag OFF: existing `-p` autostart path verbatim
- For other brands: existing autostart path verbatim
</scope>

<files>
- `src/renderer/src/composables/useKickoff.ts` — autostart entry / spec prompt assembly
- Any view that triggers autostart from a spec doc
</files>

<regression-guard>
- Spec autostart in confirm-mode (interactive PTY) unchanged
- Spec autostart for non-Claude brands unchanged
- Spec autostart for Claude with flag OFF unchanged
- Spec autostart for Claude with flag ON: spec prompt arrives correctly as first user message; follow-up chat works
</regression-guard>
</card>

<card id="C2" status="ready" depends-on="C1,B2" risk="low">

**Autostart session lifetime & idle-timeout integration.**

Make autostart sessions honor the same lifecycle as chat sessions.

<scope>
- Autostarted session uses the same idle timer mechanism from B2 (`chat.claudeSessionIdleTimeoutMinutes`)
- No separate "autostart keep-alive" setting — unified behavior
- On idle timeout: `--resume` reattach on next user turn (per E1)
- UI indication when an autostarted session has timed out
</scope>

<files>
- `src/main/services/ClaudeStreamSession.ts` (touch-up from B2)
- Cost HUD / chat status UI for idle-end indication
</files>

<regression-guard>
- Idle timeout fires correctly for both autostarted and chat-started sessions
- Resetting timer on `sendUser` and on `result` works in both cases
</regression-guard>
</card>
</workstream>

---

## Workstream D — Retry path

<workstream id="D" name="Retry">

<card id="D1" status="ready" depends-on="B2" risk="medium">

**Retry CLI spike: `--resume` retention duration.**

Before implementing the retry mechanism, measure how long the Claude CLI retains session state after process exit.

<scope>
- Spike script: spawn session, capture session_id, exit, wait N minutes, attempt `--resume <id>`
- Test at N = 1, 5, 15, 60, 240 minutes
- Document findings here as a `<decision>` block
- No production code changes
</scope>

<files>
- `docs/spikes/` — spike notes
</files>

<regression-guard>
- N/A — spike only
</regression-guard>

<open-question>
- If retention is short (minutes), retry leans heavily on full replay → cost / latency concern
- If retention is long (hours+), retry mostly hits fast path → minor concern
</open-question>
</card>

<card id="D2" status="ready" depends-on="B6,D1" risk="high">

**Kill + respawn + replay for retry.**

Implement the retry mechanism for stream-session Claude conversations.

<scope>
When user retries on a stream-session Claude conversation:

1. `claudeStream:end(conversationId)` — kill the process
2. Reset turn state in the chat store (preserve full conversation history in SQLite)
3. Try fast path: `claudeStream:start({resumeSessionId: sessionIds.claude})`; if `system/init` reports the requested session id, proceed
4. If `--resume` fails (different session id reported, or process errors out): full replay
   - `claudeStream:start({})` — fresh session
   - For each prior user turn from SQLite (excluding the retried turn and beyond): `sendUser(text)`, await `result`
   - Then `sendUser(retryPromptText)` for the actual retry
5. Surface "Reconstructing conversation history…" status part during replay; clear when retry turn begins streaming

For one-shot Claude (flag OFF) and other brands: existing retry path verbatim.
</scope>

<files>
- `src/renderer/src/stores/chat.ts` — `removeLastTurn` (~line 256), retry trigger
- `src/renderer/src/composables/useKickoff.ts` — retry entry
- Status / loading UI for replay messaging
</files>

<regression-guard>
- Retry on Codex / Cursor / Gemini / Pi unchanged
- Retry on Claude with flag OFF unchanged
- Retry on Claude with flag ON, fresh session (no prior turns): fast path, no replay UI
- Retry on Claude with flag ON, mid-conversation: fast path succeeds when CLI retains state; falls back cleanly when it doesn't
- "Rebuilding context" messaging is invisible on fast path
</regression-guard>

<open-question>
- During full replay, do we re-pay full prefill for each prior turn? D1 spike should clarify the cost profile.
</open-question>
</card>
</workstream>

---

## Workstream E — Cold-start replay

<workstream id="E" name="Cold-start replay">

<card id="E1" status="ready" depends-on="A3,B2,B6" risk="medium">

**Replay-on-reattach service.**

On app start (or when a conversation is opened whose process isn't alive), restore the session.

<scope>
Trigger points:
- App start with an active Claude stream conversation in SQLite
- User opens / switches to a Claude stream conversation whose process is dead (idle-timed-out, crashed, or never spawned this session)

Algorithm:
1. Check `claudeStream:isAlive(conversationId)` — if yes, reattach (B5 path)
2. Else, read `conversations.sessionIds.claude` from SQLite (A3)
3. Attempt `claudeStream:start({resumeSessionId})`
4. If `system/init` reports the requested session id → done
5. Else (resume failed): full replay from SQLite turn history (same mechanism as D2)
6. Replay must be lazy — only triggered on the first new user turn or explicit user "reattach" action, not eagerly on conversation switch (to avoid replay-cost surprise on browsing)
</scope>

<files>
- `src/main/services/ClaudeStreamSession.ts` — resume handling, replay orchestration
- `src/renderer/src/stores/chat.ts` — `switchConversation`, app-start hydration
</files>

<regression-guard>
- Other brands restore from SQLite exactly as they do today (no spawn until next user turn)
- One-shot Claude (flag OFF) restores exactly as today
- Stream Claude (flag ON), recent conversation: fast path, no replay
- Stream Claude (flag ON), aged-out conversation: replay works, user sees progress
- Switching to a stream conversation does NOT eagerly replay (lazy)
</regression-guard>
</card>

<card id="E2" status="ready" depends-on="E1,A1" risk="low">

**Replay cost surfacing in HUD.**

Make replay cost visible so users understand where dollars went.

<scope>
- Distinguish "replay cost" from "turn cost" in the cost HUD
- Per-turn aggregation comes from A1's per-turn accumulators
- Replay turns are tagged at the parser level so the renderer can sum them separately
- UI: collapse replay turns into a single "context reconstruction: $X.XX (N turns)" line in the chat or HUD
</scope>

<files>
- `src/main/services/StreamParserService.ts` — tag replay events
- Cost HUD UI component
</files>

<regression-guard>
- Non-replay cost display unchanged
- Replay cost is not double-counted toward session totals
</regression-guard>
</card>
</workstream>

---

## Workstream F — Regression guards & rollout

<workstream id="F" name="Regression & rollout">

<card id="F1" status="ready" depends-on="B6" risk="low">

**Smoke-test matrix.**

Manual QA checklist embedded in PR template for every card in B / C / D / E workstreams.

<scope>
Test matrix:

| Path | Flag | Expected |
|------|------|----------|
| Codex chat turn | ON | unchanged |
| Cursor chat turn | ON | unchanged |
| Gemini chat turn | ON | unchanged |
| Pi chat turn | ON | unchanged |
| Ollama chat turn | ON | unchanged |
| Claude chat | OFF | unchanged (one-shot `-p`) |
| Claude chat | ON | new persistent path |
| Claude autostart | OFF | unchanged (one-shot `-p`) |
| Claude autostart | ON | persistent, first turn from spec |
| Claude confirm-mode PTY | either | unchanged |
| Retry on Codex / Cursor / Gemini / Pi | any | unchanged |
| Retry on Claude | OFF | unchanged |
| Retry on Claude | ON | kill+respawn+replay works |
| App restart mid-conversation, Claude | ON | reattach via resume → fallback replay |
| App restart mid-conversation, other brands | any | unchanged |
| Switch between two Claude conversations | ON | both processes alive, no cross-talk |
| Idle timeout fires | ON | session ends gracefully; next turn resumes |

Add as PR template checklist; require sign-off before merge.
</scope>

<files>
- `.github/pull_request_template.md` or equivalent
</files>

<regression-guard>
- N/A — meta-card
</regression-guard>
</card>

<card id="F2" status="ready" depends-on="B2,A1" risk="low">

**Telemetry & observability.**

Structured logging for the first week post-rollout. Confirms billing assumption empirically.

<scope>
- Structured logs in `ClaudeStreamSession`: spawn, sendUser, interrupt, exit, idle-timeout, replay-attempted, replay-failed
- Cost HUD shows session lifetime and turn count
- Surface `rate_limit_event` from the stream as a HUD pill so we can observe quota state in real time
- Surface `cache_miss_reason: tools_changed` events as a HUD warning (per R3)
</scope>

<files>
- `src/main/services/ClaudeStreamSession.ts`
- `src/main/services/StreamParserService.ts` — rate_limit_event and cache_miss_reason handling
- Cost HUD UI
</files>

<regression-guard>
- No regression in existing HUD behavior
- Other brands' HUD display unchanged (they don't emit these events)
</regression-guard>
</card>

<card id="F3" status="ready" depends-on="B6" risk="low">

**Documentation refresh.**

Update project docs to reflect new transport.

<scope>
- Update `CLAUDE.md` Active Task Context section to reference MX as an active sibling milestone alongside M3
- Document the `chat.claudeStreamInput` and `chat.claudeSessionIdleTimeoutMinutes` settings keys
- Document the stream-json transport model in `docs/mx-cli-transport/` (companion doc to this orchestration)
- Note the post-June 15 default flag value
</scope>

<files>
- `CLAUDE.md`
- `docs/mx-cli-transport/` — companion design / reference doc
</files>

<regression-guard>
- N/A — docs only
</regression-guard>
</card>
</workstream>

---

## Dependency graph

```
P0 (billing verify, parallel) ──────┐
                                    │
A1, A2, A3, A4 (foundation, all parallel)
                                    ↓
                                   B1
                                    ↓
                                   B2 ──────────┐
                                    ↓           │
                                   B3           │
                                    │           │
                                   B4           │
                                    ↓           │
                                   B5           │
                                    ↓           │
                                   B6 ──────────┤
                                    ↓           │
                          ┌─────────┼─────────┐ │
                         C1        D1        F1 │ (B6 unlocks all three)
                          ↓        ↓           │
                         C2        D2 ─────────┤
                                    ↓           │
                                   E1 ──────────┤ (also needs A3)
                                    ↓           │
                                   E2           │
                                    │           │
                                  F2, F3 (parallel; F2 also depends on A1)
```

**Critical path**: P0 (advisory) → A* → B1 → B2 → B3 → B4 → B5 → B6 → D1 → D2 → E1 → F1

**Maximal parallelism (after foundation lands)**:
- B-chain (B1 → B6) is sequential
- Once B6 lands, C1/C2, D1/D2, and F1 can proceed in parallel
- E1 waits for D2 (shares replay mechanism)
- F2 and F3 can ship anytime after their deps

---

## Card execution order (recommended)

1. **P0** — file ticket immediately
2. **A1, A2, A3, A4** — parallel, all independent, ship as four small PRs
3. **B1** — flag set, lowest risk
4. **B2** — service stand-up (no user-visible change yet)
5. **B3** — IPC wiring
6. **B4** — parser lifecycle (high risk, careful review)
7. **B5** — chat store
8. **B6** — branch point goes live
9. **F1** — smoke test PR template before further B/C/D/E PRs
10. **C1, D1** — parallel
11. **C2, D2** — parallel
12. **E1** — replay reattach
13. **E2, F2, F3** — parallel polish

</orchestration>
