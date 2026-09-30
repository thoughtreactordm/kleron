---
taskId: 01M3JHD62G2Y70S2C02WV7ACF0
title: >-
  Claude session totals: dedupe per-block frames, reset per process, lock
  semantics with the real capture
status: in-review
priority: high
labels:
  - ctx
  - usage-hud
  - claude
  - quick-win
triageKind: bug
order: 6
created: '2026-09-27T22:57:38.364Z'
updated: '2026-09-28T00:50:44.458Z'
---
Card C1 of the ctx + plan usage review (2026-09-27). Sibling cards: C2 = 01M3JHD7GG…, C3 = 01M3JHD90N…, C4 = 01M3JHDACT…, C5 = 01M3JHDBSX…, C6 = 01M3JHDCYV….

## Why
F1, F5, F10, F11, F14. The figures a user watches during a turn are inflated by the block count, survive across CLI processes, and absorb history replays.

During a multi-block assistant response, Claude stream-json emits repeated usage frames for the same message id, causing mid-turn token and cache counts to multiply until the final turn result arrives. Furthermore, usage snapshots fail to clear across CLI process restarts or history replays, resulting in stale warnings, inaccurate turn counts, and duplicate costs in the HUD.

## Findings covered

### F1: One `assistant` frame per content block is summed every time; no dedupe by `message.id`

- **Severity**: high
- **Status**: CONFIRMED
- **Brand(s)**: Claude, Cursor (shared parser)
- **File:line**: `src/main/services/StreamParserService.ts:701-716`, `823-845`

What happens. The Claude CLI emits one `assistant` frame per content block, and every frame of the same message repeats the full `message.usage`. In the capture, message `msg_011Cf8SLhh5LFbBEsQHyUvBr` arrives at lines 5 (thinking) and 6 (tool_use), each with `input_tokens: 10, cache_creation_input_tokens: 25654`; message `...zFE5...` arrives at lines 21 and 22 with identical usage. The parser adds usage on every frame:

```ts
this.turn.inputTokens += inTok
...
this.cost.cacheReadTokens += cacheRead
this.emitCostFn(this.buildCostData())
```

Nothing keys on `message.id` (the field is never read in lines 626-733). The `result` frame later replaces the turn accumulator by delta (`823-845`), so the session totals converge at turn end; mid-turn they are wrong, and if the turn ends without a `result` (interrupt, process kill, idle reap) the inflation is permanent for that session because `this.turn = emptyTurn()` on the next init (`484`) discards the reference the delta needs.

Failure scenario (from the capture, turn 1). After line 18 the parent has produced four frames for two messages. The accumulator holds cache create 54,048 and cache read 51,308 (true values 27,024 and 25,654), input 36 (true 18). The HUD shows "cache 105.4K" until the `result` at line 19 brings it to 52.7K. A three-block message (thinking, text, tool_use) triples. The same inflated `turnInputTokens` reaches `LocalAgentExecutor.ts:318-323` (Ouro iteration accounting) and the `parser:cost` broadcast consumed by the run cards.

Related: the top-level `usage` case (`958-968`) adds to the same counters with no turn tracking; if a CLI version emits it alongside `assistant` frames it is a second path into the totals. `contextUsedTokens` is unaffected because it is replaced, not summed (`728-731`).

Fix direction. Track the last seen `message.id` per parser; when a frame repeats the id, replace that message's contribution instead of adding (or accumulate per id and sum ids). Keep the `result` delta as a safety net. Consider using `modelUsage` at `result` as the authoritative session total (see F11).

Verify. Promote the capture to a fixture: feed lines 1-19 and assert that after line 18 `inputTokens === 18`, `cacheCreateTokens === 27024`, `cacheReadTokens === 25654`, and that these do not change at the `result`. Add a case where the stream stops before `result` and assert the totals are not inflated.

### F5: Snapshot never resets on a new CLI process; `cacheMissReason` and `rateLimitStatus` are sticky

- **Severity**: medium
- **Status**: CONFIRMED
- **Brand(s)**: Claude, Cursor, Codex
- **File:line**: `src/renderer/src/stores/usage.ts:58-87`; `src/main/services/StreamParserService.ts:718-720`, `1407-1429`; `src/renderer/src/utils/stdoutParser.ts:72-75`

What happens. `useUsageStore.ingest` merges every field with `event.x ?? prev.x` (`usage.ts:61-86`). The parser only spreads fields it has values for (`1409-1428`; `costUsd` only when `> 0`, `contextUsedTokens` only when set). A new CLI process (resume after app restart, after idle reap, after an error) gets a fresh `AgentParser` (`ClaudeStreamSession.ts:266`) with zeroed counters, but the renderer key is still `stream:{convId}`. Nothing clears the snapshot on `agent:started` (`stdoutParser.ts:72-75` only ingests; `clearForConversation` runs only on delete or clear-chat, `chat.ts:2108`, `2601`).

`cacheMissReason` is only ever assigned when present (`718-720`) and only spread when truthy (`1428`), so the "cache miss: tools changed" warning (`ChatUsageHUD.vue:234-243`) stays for the rest of the session after a single miss. `rateLimitStatus` behaves the same (`952-954`, `1427`).

Failure scenario. Session A ran to 400K in / $3.20 / ctx 62%. App restarts, the user sends one message, the CLI resumes. First `assistant` frame: the HUD shows in 12K (new process) next to cost $3.20 (old, because the new parser's `costUsd` is 0 and omitted) and ctx from the new frame. At the `result` the cost drops to $0.11. The "session" figures are silently a mix of two processes for one turn. A tools-changed miss on turn 3 shows the warning on turns 4 to N.

Fix direction. Clear the terminal's snapshot on `agent:started` (first init of a process) in the renderer, or have the parser emit a full snapshot with explicit zeros on init. Reset `cacheMissReason` per turn (on init) and let the parser emit `cacheMissReason: null` or the store treat a missing field as cleared for that key. Decide and document whether "CTX session" means the CLI process or the conversation; if the conversation, the store should accumulate across processes (add the previous totals in) instead of replacing.

Verify. Renderer store test: ingest a full snapshot, then an `agent:started` for the same terminal, then a partial `agent:usage`; assert stale fields are gone. Parser test: `cache_miss_reason` on turn 1, none on turn 2, assert the turn-2 usage event carries no `cacheMissReason`.

### F10: `assistant.usage.output_tokens` is a placeholder; output totals and ctx omit the real output until `result`

- **Severity**: low
- **Status**: CONFIRMED (n=1)
- **Brand(s)**: Claude
- **File:line**: `src/main/services/StreamParserService.ts:703`, `728`

Capture: frames report `output_tokens` 7, 7, 1, 8, 8, 1, 2, 2 while the `result` frames report 259 and 52. The parser adds these to output totals (`708`, `713`) and includes them in `contextUsedTokens` (`728`). Mid-turn "out" is understated by two orders of magnitude and corrected at `result`; ctx omits the latest message's real output until the next frame's `input_tokens` absorbs it. Fix by not trusting `output_tokens` from `assistant` frames (use the `result` value for totals) and documenting that ctx is "as of the last request's input".

### F11: `result.usage` is per turn and `total_cost_usd` cumulative; parser matches, but `modelUsage` (cumulative, includes subagents, has `costUSD`) is ignored except for `contextWindow`

- **Severity**: low
- **Status**: CONFIRMED (n=1)
- **Brand(s)**: Claude
- **File:line**: `src/main/services/StreamParserService.ts:814-861`

Capture: turn 2's `result.usage` is `input 10, cache_creation 521, cache_read 27024, output 52`, matching only that turn's frames, while `total_cost_usd` goes 0.0799044 to 0.0839188. The parser's asymmetric handling (`823-845`) is therefore correct on this CLI, but it is untested. `modelUsage` is cumulative for the session, includes subagent usage (`cacheCreationInputTokens: 42880 = 25654 + 1370 + 15856`), and carries `costUSD`, `contextWindow`, `canonicalModel`.

Subagent inclusion is inconsistent across the HUD's figures. `total_cost_usd` (0.0799044) equals `modelUsage.costUSD`, which includes the subagent's 15,856 cache-creation tokens, so the dollar figure includes subagent work. `result.usage` (cache_creation 27,024 = 25,654 + 1,370, parent only) and the assistant path (subagent frames are routed away at `648-691`) both exclude it, so the token and cache figures do not. A turn that spawns three Haiku subagents reads as cheap in tokens and expensive in dollars with nothing linking the two. Missed opportunity: session totals could be read straight from `modelUsage` at each `result` (no delta bookkeeping, subagents included consistently, per-model breakdown available), leaving frame accumulation for mid-turn display only. Lock the current semantics with a two-turn fixture either way.

### F14: History replay writes into the conversation's live snapshot; replay cost is then shown twice

- **Severity**: medium
- **Status**: CONFIRMED
- **Brand(s)**: Claude
- **File:line**: `src/renderer/src/utils/stdoutParser.ts:72-85`; `src/renderer/src/components/panels/chat/Chat.vue:1248-1275`; `src/renderer/src/stores/chat.ts:854-859`

What happens. On a D2 history replay (`Chat.vue:1248-1275`) the renderer calls `claudeStreamStart` for the same `conversationId`, so the replay process's terminal is `stream:{convId}`, which is exactly the key the HUD reads through `usageTerminalIdFor` (`chat.ts:854-859`). In `stdoutParser.ts` the `agent:usage` branch runs and returns before the replay gate:

```ts
if (event.type === 'agent:usage') {
  usageStore.ingest(event)
  return
}
// E2: track replay turn completions ...
if (chatStore.isReplayingHistory && event.agentId === chatStore.replayTerminalId) {
```

Every replayed turn therefore stamps the conversation's main snapshot: `turnCount` climbs by one per replayed user message, `inputTokens`/`cacheReadTokens`/`costUsd` include the reconstruction, and `sessionStartedAt` is the replay process's start. The separate "context reconstruction: $X (N turns)" line (`ChatUsageHUD.vue:245-258`) is then a subset of a `costSummary` that already contains it, with nothing saying so.

Failure scenario. A 10-turn conversation restored after an app restart whose resume fails: the HUD reads "11 turns" after the user's first new message, a cost that contains the replay dollars twice on screen (once inside `$costSummary`, once in the reconstruction line), and a lifetime measured from the replay, not from the user's session.

Fix direction. Gate `agent:usage` on `isReplayingHistory && agentId === replayTerminalId` the same way content events are (route those snapshots only into `ingestReplayCost`), or have the parser flag replay snapshots so the store keeps them apart. Decide whether the reconstruction line should read "included above" or the session totals should exclude it.

Verify. Renderer store test: set `isReplayingHistory` and `replayTerminalId`, emit `agent:usage` with `turnCount: 3` and `costUsd`, assert `usageStore.get('stream:conv')` is unchanged and `getReplayCost` is updated; then clear the flag and assert normal ingestion resumes.

## Scope
`StreamParserService.ts` assistant case and `makeUsageEvent`; `usage.ts` ingest; `stdoutParser.ts` `agent:started` handling and the replay gate; new fixture from `docs/logs/claude-subagent-stream-capture-2026-09-17.ndjson` (strip ids/uuids, keep structure).

## Files
- `src/main/services/StreamParserService.ts:701-716`, `823-845` (assistant frame accumulation and result delta correction)
- `src/main/services/StreamParserService.ts:718-720`, `1407-1429` (cacheMissReason handling and usage snapshot fields)
- `src/main/services/StreamParserService.ts:703`, `728` (output token placeholder handling)
- `src/main/services/StreamParserService.ts:814-861` (result usage, total cost, and modelUsage handling)
- `src/renderer/src/stores/usage.ts:58-87` (snapshot ingestion and merge behavior)
- `src/renderer/src/utils/stdoutParser.ts:72-85` (agent:started handling and history replay gate)
- `src/renderer/src/components/panels/chat/Chat.vue:1248-1275` (history replay process invocation)
- `src/renderer/src/stores/chat.ts:854-859` (usageTerminalIdFor mapping)
- `docs/logs/claude-subagent-stream-capture-2026-09-17.ndjson` (capture reference for fixture)

## Acceptance
- [ ] Two frames with the same `message.id` contribute once to turn and session totals.
- [ ] Totals after the `result` frame equal the totals just before it for a well-formed turn.
- [ ] A turn that ends without `result` leaves totals equal to the sum of distinct messages.
- [ ] `agent:started` (first init of a process) clears the terminal's snapshot in the store, or the parser's first snapshot carries explicit values for every field.
- [ ] `cacheMissReason` is cleared on the next init and the HUD warning disappears.
- [ ] Two-turn fixture asserts `result.usage` per turn and `total_cost_usd` cumulative (F11), and `output_tokens` from `assistant` frames is not used for totals (F10).
- [ ] During history replay, `agent:usage` for the replay terminal does not touch the conversation's live snapshot; the reconstruction line and `costSummary` do not present the same dollars twice (F14).
- [ ] Decision recorded in the HUD tooltip or docs: "session" means the CLI process, and whether subagent work is inside the token figures as it already is inside the dollar figure (F11).

## Test plan
parser fixture tests as above; renderer store test for the reset; keep `claudeSubagent.test.ts` green.

## Open questions
6. On `--resume`, does `total_cost_usd` include the prior process's cost? (Decides whether the cost jump in F5 is a reset or a restoration.)
8. Product decision: should "CTX session" mean the CLI process (current behaviour) or the conversation? C1 (01M3JHD62G…) assumes process and documents it.

## Source
From the ctx + plan usage code review, 2026-09-27 (docs/plans/usage-port/ctx-review.md, gitignored).

## Progress (2026-09-28, feat/provider-usage)
Done in commit `fix(ctx): count Claude session tokens once per message and reset per process` and `fix(ctx): keep history replays out of the live session figures`:
- F1: assistant usage deduped by `message.id`.
- F5: every usage event carries every counter (zeros included) so a new process never inherits the last one's totals, for Claude (`StreamParserService.makeUsageEvent`) and Codex (`CodexParserService.makeUsageEvent`); `cacheMissReason` clears at the next turn.
- F10: mid-turn placeholder `output_tokens` no longer feeds totals or context occupancy.
- F11: per-turn vs cumulative semantics documented in the parser.
- F14: replay usage feeds only the context-reconstruction line; session cost and turn count exclude it.
