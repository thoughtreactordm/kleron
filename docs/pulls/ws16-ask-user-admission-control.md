# One unanswered question per conversation (ask-user admission control)

**Branch:** `ws16/ask-user-admission-control`
**Card:** `01KYTG6VEQBJSDZ7RNQ8Q7DDTG` — WS16-12 · Concurrent kleron_ask_user calls stack up
**Phase:** 0.9 / WS16 — related to WS11 (Agents & Models)

## Summary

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
