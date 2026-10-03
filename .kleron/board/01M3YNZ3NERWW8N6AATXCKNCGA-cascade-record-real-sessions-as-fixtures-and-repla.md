---
taskId: 01M3YNZ3NERWW8N6AATXCKNCGA
title: 'cascade: record real sessions as fixtures and replay them offline'
status: in-review
priority: medium
labels:
  - antigravity
  - cascade
  - testing
workstream: WS21
workstreamId: WS21-31
dependsOn:
  - 01M3AXP0W0YRYSBTRRK5P4WRM1
effort: medium
order: 140
created: '2026-10-02T16:08:13.232Z'
updated: '2026-10-02T16:08:13.232Z'
---
**Cascade unit tests use hand-written fakes, and the WS21-14 harness needs a live server and spends quota. There's nothing in between: no recorded real sessions that `npm test` can replay.**

Michael's Kiro adapter (WS28, on `0-26-0/integration`) has exactly that in-between layer:

- `scripts/spike-kiro-acp-probe.mjs` records real sessions to `.ndjson` fixtures.
- `__tests__/fakeAcpAgent.ts` replays them step by step, and can inject crashes and stalls at chosen points.

avenor adds a safeguard. `TestRPC115FixturesAreRedacted` ([`rpc_fixtures_test.go`](https://github.com/sdougbrown/avenor/blob/main/internal/runtime/agy/rpc_fixtures_test.go)) fails if a committed fixture contains a home path, a certificate or key, a loopback port, or a PID.

## Work

- Add a recording mode to the WS21-14 harness. It writes every Cascade request and response, or stream frame once WS21-30 lands, to `.ndjson` under `src/main/adapters/antigravity/__fixtures__/`, with a redaction pass.
- Add a fake Cascade server for vitest that replays a fixture. It should reuse the replay approach of `fakeAcpAgent.ts`, and share code where it doesn't depend on ACP.
- Add a test, like avenor's, that fails if a committed fixture contains a home path, port, PID, token or key.
- Record a starter set:
  - a basic turn
  - a turn with tool calls
  - a `run_command` permission, both allowed and denied
  - a background task
  - a subagent
  - cancel mid-turn
  - an exhausted quota
  - a resumed session

## Test

The protocol and session suites run against the starter fixtures in `npm test`, with no network. Recording a fixture again and replaying it gives the same events.

## As built (2026-10-02)

- `AntigravityServerManager.setWireTap` observes every unary RPC with a per-call `seq`; `__live__/cascadeFixtureRecorder.ts` writes redacted NDJSON and collapses identical consecutive polls. `__live__/recordFixtures.live.ts` records the starter set with the protocol on `transport: 'poll'`, since steps consumed from the push stream never reach the tap.
- `__tests__/fakeCascadeServer.ts` replays a fixture to the real client and protocol. Trajectory reads are rebuilt into states in response order (reads overlap live) and served one state per poll, so the number of polls need not match the recording; the stream is derived from the same states; the contract check's probes are answered like the real server.
- `cascadeFixtureRedaction.test.ts` fails on any committed fixture with a home path, drive path, loopback port, token, key or non-zero pid.
- Recorded: basic turn, tool calls, permission allowed and denied, background task, subagent, cancel mid-turn, resumed session. Not recorded: an exhausted quota (not reproducible on demand) and stream frames (the fake synthesizes them).
- Not shared with the Kiro adapter: its fake replays JSON-RPC through the ACP SDK; only the fixture-loader shape was copied.
