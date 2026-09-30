---
taskId: 01M3CFPCS91E2DSV2A1ZA95CXP
title: 'cascade: stop sending a Heartbeat before every RPC'
status: in-review
priority: high
labels:
  - antigravity
  - cascade
  - performance
  - rpc
workstream: WS25
workstreamId: WS25-1
effort: medium
order: 10
created: '2026-09-25T14:32:16.412Z'
updated: '2026-09-25T20:51:19.453Z'
---
**Every Cascade RPC is preceded by a `Heartbeat` RPC, which doubles request traffic during a turn.**

`AntigravityServerManager.callRpc` (`src/main/adapters/antigravity/AntigravityServerManager.ts:464-472`) calls `ensureRunning()`. Whenever an endpoint already exists, `ensureRunning()` (`:392-401`) awaits `isHealthy()`, and `isHealthy()` (`:996-1003`) is `rpc('Heartbeat')`.

This affects every trajectory poll, park-watch tick, warm-up settle tick, send, cancel and `LoadTrajectory`.

## Measured

- **Spy over 401 polls** (`docs/plans/bench/agHeartbeat.spec.ts`): `{"Heartbeat":402,"GetCascadeTrajectorySteps":401,"SendUserCascadeMessage":1}`.
- **Scale:** at the 500 ms poll interval and measured turn lengths (p50 211 s, p90 608 s), that's up to **+422 / +1,216 extra HTTPS requests per turn**. A 15-minute park adds about 360 more.
- **Latency:** heartbeat latency is also added to every tick before the real call goes out.

## Work

- In `callRpc`, use `this.endpoint` directly when it's set, and only call `ensureRunning()` when there is no endpoint.
- On a transport failure, clear `this.endpoint` and retry once through `ensureRunning()`. This is the same "check health only after a failure" pattern `getModelResponse` already uses (`:654-663`).
- **Retry only when it's safe.** Retry on connection-refused, or only for idempotent reads (`GetCascadeTrajectorySteps`, `Heartbeat`, `LoadTrajectory`). After ECONNRESET or a timeout, a `SendUserCascadeMessage` or `CancelCascade` may already have reached the server, and resending it would double it.
- Move the `ownedServerIsStale()` recycle check out of the per-RPC path, into `configure()` (where settings changes arrive) or `session.start()`.

## Test

- Turn `agHeartbeat.spec.ts` into a real test: at most 1 `Heartbeat` across a multi-poll turn.
- A connection-refused error on a poll recovers through `ensureRunning()`.
- A reset on `SendUserCascadeMessage` is not retried.

## Verification

`npx vitest run src/main/adapters/antigravity`, then `npm run lint && npm run typecheck`. Live: run a Gemini turn and confirm the turn behaves normally.

Report: `docs/plans/review-stephen-contributions-2026-09-25.md` (finding A1).
