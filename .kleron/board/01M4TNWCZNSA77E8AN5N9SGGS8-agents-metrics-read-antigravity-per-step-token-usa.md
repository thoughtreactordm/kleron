---
taskId: 01M4TNWCZNSA77E8AN5N9SGGS8
title: 'Agents metrics: read Antigravity per-step token usage'
status: in-review
priority: medium
labels:
  - agents-panel
  - analytics
  - antigravity
workstream: WS9
workstreamId: WS9-23
order: 0
created: '2026-10-13T13:05:28.563Z'
updated: '2026-10-13T18:58:38.919Z'
---
**Antigravity runs report no token usage, though the Cascade stream carries it on every step.**

Steps carry `modelUsage` with `inputTokens`, `outputTokens`, `thinkingOutputTokens`, `responseOutputTokens` and `cacheReadTokens`. See `src/main/adapters/antigravity/__fixtures__/tool-calls.ndjson:17,27` and `subagent.ndjson:17`. `AntigravityCascadeClient.ts:156` types it as `Record<string, unknown>`, and nothing reads it. The adapter never emits `agent:usage`. The model's context window (`maxTokens`) already reaches the catalog (`AntigravityServerManager.ts:200,957`).

## Work
- Type `modelUsage` in `AntigravityCascadeProtocol.ts` / `AntigravityCascadeClient.ts` from the fixtures. Record which fields count toward output tokens: is `outputTokens` already thinking + response? Confirm from the fixtures before summing.
- In `src/main/adapters/antigravity/session.ts`, accumulate per session and emit `agent:usage` with `usageSource: 'antigravity'`. Include turn and cumulative input/output, `cacheReadTokens`, and `contextUsedTokens` / `contextLimit` from the catalog's `maxTokens`. Follow the HTTP adapter's emitter (`http-agentic/session.ts:357-378`).
- Don't double-count steps that are replayed when a conversation is resumed (`__fixtures__/resumed-session.ndjson`).

## Acceptance
- The chat usage HUD shows tokens and a context bar for Antigravity conversations.
- Fixture tests cover a basic turn, a turn with tool calls and a subagent, and a resumed session.
- Read `PROTOCOL.md` first, and update it with the usage fields.

Origin: the Agents wide-mode metrics survey (after WS9-21).
