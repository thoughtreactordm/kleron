---
taskId: 01KYTG6VEQBJSDZ7RNQ8Q7DDTG
title: >-
  Concurrent kleron_ask_user calls stack up — no per-conversation admission
  control
status: in-review
priority: high
labels:
  - main
  - adapters
  - cursor
  - bug
workstream: WS16
workstreamId: WS16-12
workstreamDependsOn:
  - WS11
effort: medium
order: 30
created: '2026-07-30T21:52:08.662Z'
updated: '2026-08-20T15:21:00.000Z'
---
**Agent:** _tbd_ (effort: medium) · the agent isn't failing to wait — it's waiting on five questions at once, and nothing stops it.

**Goal:** One unanswered question per conversation. A blocking interaction arriving while another is pending is queued or refused, never rendered as a second live card.

### Reported symptom
Grok/Cursor issues `ask_user`, appears not to wait for a response, and proceeds to call the tool repeatedly. The chat fills with unanswered questions and the conversation is blocked until every one of them is answered.

### Diagnosis (verified in code)
**The call is going through the bridge.** Kleron's Question UI renders, and that UI is only reachable via `kleron_ask_user` → `ctx.requestDecision()` → the broker's synthetic `agent:permission-request` event. So this is not a native Cursor tool bypassing the Runtime Adapter.

**And the tool does block.** `kleron_ask_user`'s handler (`kleronTools.ts:1424-1437`) is `await ctx.requestDecision(...)`; `KleronMcpService` holds the MCP HTTP response open until the broker resolves (`KleronMcpService.ts:11-12`).

**The actual defect — `KleronMcpInteractionBroker` has no admission control:**
- `wait()` (`:44-70`) unconditionally constructs a promise and `pending.set(requestId, …)`. `pending` is a `Map` keyed by **requestId**, not by conversation.
- `hasPendingFor(conversationId)` (`:85-90`) exists — but its only job is suspending idle/exit cleanup (`cursor/session.ts:~291-305`). **It never gates a new interaction.**
- So N blocking calls from one conversation produce N held-open responses and N pending entries. The renderer's `pendingPermissions` is a `Map<convKey, list>` (`stores/chat.ts:~414`) and renders the whole list → N question cards.

**This explains the symptom exactly, including the part that looks contradictory.** The agent *is* waiting — on all of them simultaneously. A model that emits several `kleron_ask_user` calls in one assistant turn (parallel tool-calling, which Grok/Cursor does) gets every one admitted, so "didn't wait" and "blocked until all are answered" are the same event seen from two angles.

**Still to confirm before coding** (one log run settles it): capture the repro with `KLERON_STREAM_DEBUG=1` and check whether the calls arrive as one parallel batch in a single turn (expected) or genuinely sequentially. If sequential, the broker is resolving early instead and this becomes a promise-lifecycle bug — different fix, so verify first.

### Scope
- **Per-conversation admission control in the broker.** `wait()` consults `hasPendingFor(conversationId)` before registering. On a conflict, pick one and apply it consistently:
  - **Refuse** — return a tool error ("a question is already awaiting the user; wait for its answer before asking another"). Simplest, and it teaches the model the protocol in-band.
  - **Queue** — hold the call and admit it when the current one resolves. Better UX, but a queued MCP response sits open for the full duration of the earlier question plus its own, so re-check it against `agents.mcp.interactionTimeoutMinutes`.
  Refuse is the recommended default; the model can re-ask, and a 30-minute held response is a real resource.
- Apply to **all** blocking tools, not just `kleron_ask_user` — `kleron_propose_plan` and the gated domain tools go through the same `wait()`.
- Claude's native `AskUserQuestion` path does not route through this broker. Check whether it can produce the same pile-up; if so, the guard belongs at the renderer's `pendingPermissions` layer too, so one fix covers both.
- Note the schema already caps a *single* call at 4 questions (`kleronTools.ts:1421`). The uncapped axis is the number of *calls*.
- Cancellation must still work: `cancelByConversation` / `cancelBySessionToken` must drain a queued interaction as well as the active one, or an interrupt will strand it.
- Once the guard exists, decide whether an in-band refusal message is enough steering or whether the Runtime Adapter's steer surface needs a line about asking one question at a time ([[claude-ignores-mcp-tool-descriptions]] — description text alone is unreliable for some brands).

### Verify
- Reproduce the flood first, on the record, and attach the frames showing whether the calls were batched.
- After the fix: same prompt → exactly one question card; answering it lets the agent proceed (and re-ask if it still needs to).
- Refused/queued call → the agent receives an actionable result and does not hard-fail the turn.
- Same behavior for `kleron_propose_plan` and a gated domain tool.
- Interrupt the turn with a question pending (and one queued) → both are cancelled, no orphaned pending entry, no leaked MCP token, no held-open response.
- The idle timer still does not kill a session sitting on an unanswered question (existing behavior — must not regress).
- Let `agents.mcp.interactionTimeoutMinutes` expire → clean, explained failure, no retry storm.
- Repeat on Codex, which shares the broker.
- `npm run lint && npm run typecheck` plus `KleronMcpInteractionBroker.test.ts` — add cases for the concurrent-admission path (electron-free, [[vitest-no-electron-stub]]).

### Second defect — the answer never reached the agent (found in live test, 2026-08-20)
Admission control worked: one card, no re-ask. But the agent still lost the answer.

`cursor-agent` calls MCP tools as `client.callTool({name, arguments})` with no `RequestOptions`, so the SDK's default `6e4` applies — the tool call is abandoned at 60s with `MCP error -32001`. Kleron held the response open for `interactionTimeoutMinutes` (30). Answering minutes later resolved into a request nobody was reading.

Not fixable by config: no timeout field in `.cursor/mcp.json`, no `MCP_*`/`CURSOR_*_TIMEOUT` env var, no `onprogress` handler (so progress keep-alive can never reset the timer), and MCP tasks throw `InvalidRequest` on its tool-executor path.

Fix: the broker now *detaches* at `agents.mcp.interactionAckSeconds` (45) — tool call released with a non-error "wait, don't retry" result, while the card stays live and keeps the admission slot. A late answer comes back as `detached` and the renderer replays it as a user turn via `onSubmit()`. MCP-over-HTTP brands only; the in-process loop and Claude's stdin path are unaffected.

### Lifecycle / sign-off
Related to WS11 (Agents & Models). Branch `ws16/ask-user-admission-control`. Push → in-review.
