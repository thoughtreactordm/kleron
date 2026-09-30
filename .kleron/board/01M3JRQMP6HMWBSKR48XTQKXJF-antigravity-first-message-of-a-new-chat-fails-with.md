---
taskId: 01M3JRQMP6HMWBSKR48XTQKXJF
title: >-
  Antigravity: first message of a new chat fails with "executor has not
  processed the previous input yet" after the MCP warm-up
status: in-review
priority: high
labels:
  - bug
  - antigravity
  - cascade
  - mcp
  - production-only
triageKind: bug
order: 13
created: '2026-09-28T01:05:41.038Z'
updated: '2026-09-28T02:56:19.099Z'
---
Found in prod-build QA, 2026-09-28. Reproduces on `0-24-0-integration` (B2, `20db20b1`, same content as #111's merge) and on the provider-usage branch (B7, `9a88ea2e`). It isn't caused by the usage work.

### Symptoms
Start a new Antigravity chat (any Gemini model) and send `hi`. The reply is:

```
Antigravity SendUserCascadeMessage HTTP 500: {"code":"unknown","message":"executor has not processed the previous input yet (error ID: …)"}
```

and the session stops. Sending again usually works, because it starts a fresh session.

- **B2:** 1 of 2 new chats failed.
- **B7:** 2 of 2 failed. Two tries each is too few to tell whether B7's extra `RetrieveUserQuotaSummary` call on the same language server makes it more likely; treat that as unproven.

### Evidence (B7 log, `C:\temp\kleron-qa-profiles\b7-usage\logs\diagnostics.jsonl`)
```
01:00:26.092 [AntigravitySession] cascade-ready   cascadeId 72a30562…  resumed:false
01:00:26.092 [AntigravitySession] warmup-start
01:00:26.379 [AntigravitySession] warmup-done     ms:287 handshake:true settled:true
01:00:26.408 [AntigravitySession] protocol-fatal-error  SendUserCascadeMessage HTTP 500 … executor has not processed the previous input yet
01:00:26.409 [AntigravitySession] turn-end / stop
```
The first attempt (Gemini 3.1 Pro, 01:00:16–17) is identical: warm-up done with `settled:true`, fatal error 22 ms later.

### Cause
Before the first message, `warmMcp()` (`src/main/adapters/antigravity/session.ts:735-796`, called at `:890`) sends a hidden warm-up message (`MCP_WARMUP_TEXT`, `:57`) to make Antigravity connect to Kleron's MCP server, waits for the MCP handshake, cancels the invocation (`:781`), then waits for the warm-up's trajectory steps to be terminal (`waitForWarmupSettled`, `:798`, `IN_FLIGHT_STATUS` `:65`, timeout `MCP_WARMUP_SETTLE_TIMEOUT_MS` 3000 `:62`). The code already names this exact error (`:782-786`, "seen live 2026-09-25"). The settle check was the fix for it, but it isn't sufficient: the steps can all look terminal (`settled:true`) before the server's executor has processed the cancelled input, so the user's send still arrives too early.

The user's send is `AntigravityCascadeProtocol.ts:1211` (`sendUserCascadeMessage(sendParams, timeoutMs, abortSignal)`); the failure surfaces as `protocol-fatal-error` (`session.ts:1170`).

### Fix direction
Don't rely on step status alone. Treat this specific error as retryable on the first send after a warm-up: when `SendUserCascadeMessage` fails with HTTP 500 whose message contains `executor has not processed the previous input yet`, wait briefly (e.g. 150 ms, then 300, 600) and retry the same send, up to a small bound (about 2 s total), before failing the turn. Only this error, only while no user step has been recorded, so a real failure is never retried into a duplicate message. Keep the settle wait: it still removes most of the window.

### Repro
1. Packaged build, fresh profile, Antigravity signed in, MCP enabled.
2. New chat on Gemini 3.8 Flash (High) or Gemini 3.1 Pro (High), send `hi`. Repeat with a few new chats.
3. `(Select-String -Path "<profile>\logs\diagnostics.jsonl" -Pattern "executor has not processed").Count` should be 0 after the fix.

### Acceptance
- [ ] The first message of a new Antigravity chat no longer fails with this error (10 new chats in a row, packaged build).
- [ ] Retry applies only to this error on the first send after warm-up; other send errors fail as before.
- [ ] A unit test with the fake Cascade client: first `sendUserCascadeMessage` rejects with this 500, second succeeds, and the turn completes with the user's message sent exactly once.
- [ ] Log a `send-retry` event with the attempt count, so the diagnostics log shows how often it happens.
