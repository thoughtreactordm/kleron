# One unanswered question per conversation (ask-user admission control)

**Branch:** `ws16/ask-user-admission-control`
**Card:** `01KYTG6VEQBJSDZ7RNQ8Q7DDTG` — WS16-12 · Concurrent kleron_ask_user calls stack up
**Phase:** 0.9 / WS16 — related to WS11 (Agents & Models)

## Part 2 — the answer never reached the agent

Admission control landed and held: the live Grok test produced exactly one card
and no re-ask. But the agent still lost the answer, and the cause was a second,
independent defect that admission control had been masking.

**Root cause: a blocking tool call cannot outlive its MCP client.** `cursor-agent`
invokes tools as `this.client.callTool({name, arguments})` — two arguments, no
`RequestOptions` — so the MCP SDK applies `n?.timeout ?? 6e4`. At 60s the client
abandons the request and the agent sees `MCP error -32001: Request timed out`.
Kleron meanwhile held the response open for `interactionTimeoutMinutes` (30).
Answering minutes later resolved the broker into a request nobody was reading,
so the reply went nowhere and the turn was already over.

The 60s ceiling is not negotiable from our side:

- **No config knob.** `.cursor/mcp.json` parsing accepts only the server map; the
  bundle has no `MCP_*` / `CURSOR_*_TIMEOUT` env var.
- **Progress keep-alive is inert.** Resetting the timer needs `onprogress`, which
  mints the `progressToken`. cursor-agent never registers one, so no progress
  notification can reach it and `resetTimeoutOnProgress` stays off.
- **MCP tasks are unreachable.** The agent's tool executor uses plain `callTool`,
  which throws `InvalidRequest` for a task-required tool.

**Fix: separate the tool call's lifetime from the interaction's.** At
`agents.mcp.interactionAckSeconds` (default 45) the broker *detaches* — it
releases the tool call with `InteractionDetachedError` while the card stays on
screen, the admission slot stays claimed, and the hard timeout stays armed. The
tool returns `INTERACTION_DETACHED_MESSAGE`, a **non-error** result telling the
model to stop and wait rather than retry. When the user finally answers,
`resolve()` reports `detached` and the renderer replays the answer as a normal
user turn through `onSubmit()` — the same path `approvePlan` already uses, so a
reaped session restarts and a mid-turn answer queues.

The fast path is unchanged: answer inside 45s and the tool result carries the
answers inline. In practice that path is rare — a 3–4 question planning card
takes minutes — so **detach is the primary flow, not a fallback**.

Scope: MCP-over-HTTP brands only (Cursor/Grok, Codex). The in-process
http-agentic loop passes no `ackSeconds` (no client, no timeout) and Claude's
native `can_use_tool` path writes to stdin, which never times out.

### Files changed (part 2)

- `KleronMcpInteractionBroker.ts` — `ackSeconds`, `InteractionDetachedError`,
  `isDetached()`, `onDetachedExpiry`; `resolve()` now returns
  `delivered | detached | unknown`.
- `KleronMcpService.ts` — passes `ackSeconds`; suppresses the cancel broadcast on
  detach so the card survives.
- `kleronTools.ts` — ask_user / propose_plan / `gateOr` map detach to a non-error
  result.
- `claudeStreamIpc.ts` / `kleronMcpHandlers.ts` / preload — `{delivered,
  needsResume}` and a pre-resolve `isInteractionDetached` query.
- `chat.ts` / `ChatPermissionPrompt.vue` / `Chat.vue` — echo when delivered,
  `resume` when not; covers answers, plan approve/reject, and gated writes.
- Settings — `agents.mcp.interactionAckSeconds` (schema, defaults, metadata,
  Runtime Adapter tab, search registry).

### Verification (part 2)

- [x] `KleronMcpInteractionBroker.test.ts` — 7 detach cases (slot held, re-ask
      refused, late answer reports `detached`, in-window still `delivered`, no
      `ackSeconds` = full blocking wait, expiry callback, cancel drains)
- [x] `chat.ingestion.test.ts` — `needsResume` true on detach, false in-band
- [x] `npm run lint` (0 errors), `typecheck:node`, `typecheck:web`
- [ ] Manual: Grok/Cursor ask_user, answer after 2+ min → agent resumes
- [ ] Manual: same on Codex, and `kleron_propose_plan`
- [ ] Manual: answer within 45s → inline tool result, single echo, no duplicate

Pre-existing failures on this branch, unrelated and reproducible on a clean
tree: `KanbanService.test.ts`, `adapters.test.ts`.

## Part 1 — Summary

A conversation now admits **one** blocking MCP interaction at a time. Parallel `kleron_ask_user` / `kleron_propose_plan` / gated-tool calls are refused in-band instead of stacking live question cards.

- **`KleronMcpInteractionBroker.wait()`** throws `InteractionBusyError` synchronously when `hasPendingFor(conversationId)` is already true. Refused calls never enter `pending`, so they cannot hold an MCP HTTP response open.
- **`requestDecision`** (MCP service + HTTP-agentic session) claims the slot **before** emitting `agent:permission-request`, so a refused call never flashes a card or broadcasts `interaction-cancelled`.
- **Refuse, not queue.** A queued MCP response would sit open for the earlier question plus its own, against `agents.mcp.interactionTimeoutMinutes`. The model gets `INTERACTION_BUSY_MESSAGE` as a tool error and can re-ask after the current card is answered.
- **Claude native path:** `AskUserQuestion` / `ExitPlanMode` do not go through this broker. The renderer now auto-denies a second interactive card with the same message. Generic gated writes may still queue (existing CLI permission UX).
- **Steering:** in-band refusal is the real lever for Grok/Cursor (parallel tool-calling). Tool descriptions and the HTTP-agentic system prompt mention one-at-a-time. The Runtime Adapter’s Claude delegator steer was **not** extended — that surface is Claude/delegator-only, and Claude uses native `AskUserQuestion`.

## Files Changed

- `src/main/services/KleronMcpInteractionBroker.ts` — per-conversation refuse; `InteractionBusyError`; debug logs under `KLERON_STREAM_DEBUG=1`.
- `src/main/services/KleronMcpInteractionBroker.test.ts` — parallel-batch, cross-tool, resolve/timeout/cancel slot-free, two-conversation cases.
- `src/main/services/KleronMcpService.ts` / `src/main/adapters/http-agentic/session.ts` — admit-before-emit.
- `src/main/adapters/http-agentic/tools/kleronTools.ts` — ask_user / propose_plan descriptions.
- `src/shared/streamEvents.ts` — shared `INTERACTION_BUSY_MESSAGE`.
- `src/renderer/src/stores/chat.ts` — one live interactive card per conversation.
- `src/renderer/src/stores/__tests__/chat.ingestion.test.ts` — second AskUserQuestion denied; two writes still queue.

## Acceptance Criteria

- **One unanswered blocking MCP interaction per conversation:** Met — `wait()` refuses extras; tests cover a 3-call parallel batch in one tick.
- **Refused call is an actionable tool error, not a hard-fail / extra card:** Met — `InteractionBusyError` is thrown before emit; handlers already map thrown errors to `isError` tool results (`kleronTools.ts` catch / `gateOr`).
- **Applies to all broker-backed blocking tools:** Met — ask_user, propose_plan, and gated domain tools share `wait()`.
- **Claude native AskUserQuestion cannot stack questionnaires:** Met at the renderer (`ingestPermissionRequest`); CLI `can_use_tool` is typically serial, but `ChatPermissionPrompt` renders the whole list so the cap is belt-and-suspenders.
- **Cancel/interrupt still drains pending:** Met — refuse-mode has no queue to strand; `cancelByConversation` / `cancelBySessionToken` still reject the active entry. A refused call never registered.
- **Idle timer still suspends on an unanswered question:** Met — `hasPendingFor` is unchanged (still true while the admitted interaction is live).
- **Timeout still frees the slot with a clean error:** Met — existing timeout test plus “admit after timeout”.
- **Steer decision:** In-band refusal + description/HTTP prompt. Did **not** add a line to `DELEGATOR_GUIDANCE` (wrong brand/surface).
- **Lint + typecheck + broker tests:** Met.

## Test Plan

- [x] `npx vitest run` `KleronMcpInteractionBroker.test.ts` + `chat.ingestion.test.ts` — 29/29 pass
- [x] `npm run lint` — zero errors; existing `vue/no-v-html` warnings remain
- [x] `npm run typecheck:node` — pass
- [x] `npm run typecheck:web` — pass (needs generated `auto-imports.d.ts`, gitignored)
- [ ] Manual: Cursor/Grok — prompt that previously flooded questions → exactly one card; answering lets the agent proceed / re-ask
- [ ] Manual: same prompt on Codex (shares the broker)
- [ ] Manual: `kleron_propose_plan` or a gated domain tool while a question is pending → tool error, no second card
- [ ] Manual: interrupt with a question pending → card drops, no orphaned broker entry, no held-open MCP response
- [ ] Manual: idle timer does not kill a session sitting on an unanswered question
- [ ] Manual: let `agents.mcp.interactionTimeoutMinutes` expire → explained failure, slot frees, no retry storm
- [ ] Optional: `KLERON_STREAM_DEBUG=1` — look for `[KleronMcpBroker] admit` once and `refuse` for the rest of a parallel batch
