---
taskId: 01M3AXP0W0YRYSBTRRK5P4WRM1
title: 'cascade: live probe harness and test battery'
status: backlog
priority: high
labels:
  - antigravity
  - cascade
  - testing
workstream: WS21
workstreamId: WS21-14
effort: high
order: 97
created: '2026-09-24T23:58:15.411Z'
updated: '2026-09-24T23:58:15.411Z'
---
**Nothing in Kleron's Cascade integration has ever been tested against a real language server.** Every test under `src/main/adapters/antigravity/__tests__/` uses fakes. The `cascade-spike/*` docs cited in code comments came from the Nimbalyst origin and are not in the repo. Many behaviours are only inferred or `[DESCRIPTOR-ONLY]` in `PROTOCOL.md`.

That gap is expensive. On 2026-09-24 it hid the fact that **Kleron's MCP tools are missing on the first turn of every new cascade** (see the WS21 warm-up card), and it left the ~4-minute delegate stalls undiagnosable.

This card builds a reusable live harness and runs a full battery against it. Every finding lands in `PROTOCOL.md`, and every improvement gets its own follow-up card.

## Harness (reuse, no new dependencies)

- **Config.** A separate `vitest.live.config.ts` that includes only `src/main/adapters/antigravity/__live__/**/*.live.ts`. The default config includes `src/**/*.{test,spec}.ts`, so it never picks these up, and CI and `npm test` are unaffected. No env-var tooling is needed. Add the script `"probe:cascade": "vitest run --config vitest.live.config.ts"`.
- **Real stack.** Drive the real `AntigravityServerManager` → `AntigravityCascadeClient` → `AntigravityCascadeProtocol`. All three are Electron-free: their imports are Node builtins and local modules.
- **Self-hosted probe MCP server.** Use `@modelcontextprotocol/sdk` (already a dependency).
  - It must be **streamable HTTP**, the only transport Antigravity's MCP client speaks (`[LIVE]` in `PROTOCOL.md`).
  - Give it dummy tools `probe_echo` and `probe_slow`.
  - Log every request with timestamp, headers and query string.
  - That gives the exact handshake time and the auth carrier without needing Kleron running or `GetMcpServerStates`.
- **Safety.**
  - Each probe runs in a fresh `os.tmpdir()` workspace with seeded dummy files, never the repo.
  - Use `interactionMode: 'ask'` with a handler that allows only the probe's declared commands.
  - Default model is `gemini-3.8-flash-high`. Use `gemini-pro-agent` only for model-parity probes.
  - Cancel the cascade in `finally`.
- **Cost and visibility.** Probes spend real Antigravity quota. When the attached hub is the IDE's, probe cascades show up in the Antigravity IDE history.
- **Output.**
  - A JSON results file per run, in gitignored `docs/plans/cascade-probe-results/`.
  - Each finding written back into `src/main/adapters/antigravity/PROTOCOL.md`, tagged `[LIVE yyyy-mm-dd]`.

## Battery

Each row records pass/fail plus measured values, and ends in a verdict: **confirmed**, **contradicts <code/comment>**, or **improvement → follow-up card**.

| # | Area | Probe |
|---|---|---|
| A1 | MCP attach | Baseline: new cascade, turn 1 asks for `probe_echo` via `call_mcp_tool`. Expect it missing. Confirm on Flash and Pro |
| A2 | MCP attach | Handshake vs generation timing: the MCP server's first request vs the first `PLANNER_RESPONSE` step |
| A3 | MCP attach | Send → wait for handshake → `CancelCascadeInvocation` → turn 2. Are the tools present? Decides whether warm-up can be nearly free |
| A4 | MCP attach | Resumed cascade (`LoadTrajectory`) with a **new** server name, simulating an app restart. Tools on its first turn? |
| A5 | MCP attach | Server name changes mid-cascade. Does the old name linger or collide? |
| A6 | MCP attach | Two concurrent cascades, distinct server names. Any cross-talk? (per-name cache gotcha, `PROTOCOL.md`) |
| A7 | MCP attach | Auth carrier: `?token=` vs `Authorization` header, which one Antigravity sends (`cascadeMcpConfig.ts:52-57`, unverified) |
| A8 | MCP attach | Turn 2+: is every tool listed, and does a gated-off tool stay absent? |
| B1 | Warm-up cost | `maxGeneratorInvocations:1` + small `completionMaxTokens`: wall time, tokens, whether the server clamps `completionMaxTokens` (`AntigravityCascadeClient.ts:98`, unverified) |
| B2 | Warm-up cost | Does a warm-up exchange left in history change turn-2 behaviour? Compare candidate warm-up texts |
| C1 | Stalls | Reproduce the ~4-minute delegate stall (6 of 12 jobs on 2026-09-24). Dump the last step types and statuses at stall time |
| C2 | Stalls | Is the 90s nudge accepted mid-generation? Does `maxGeneratorInvocations` reset per send? (`cascadeStallWatchdog.ts:48-59`, assumptions 1-4) |
| C3 | Stalls | `antigravity.turnTimeoutMs` (120s) doubles as the pending-step budget (`session.ts:272-278`). Does a legitimate 150s tool step get killed? |
| D1 | Background | Does a launch step ever leave `RUNNING`? Capture the exact banner and task-id format (`<cascadeId>/task-<stepIndex>`?) |
| D2 | Background | `run_command` whose output merely quotes a launch banner (e.g. `cat` a doc). The remaining ghost-task gap from the WS21 review |
| D3 | Background | `schedule` timer launch and wake-up shape |
| D4 | Background | Steps landing between the parked watcher's last poll and a new send (the accepted gap, `PROTOCOL.md` 301-304). Are they really lost? |
| E1 | Interactions | Under `ask`, which arms actually fire: `filePermission`, `askQuestion`, `mcp`, `approvalInteraction`, `elicitation`. All `[DESCRIPTOR-ONLY]` today |
| E2 | Interactions | **Security, run first.** Writes outside the tracked workspace. `PROTOCOL.md` records `[LIVE]` that `write_to_file` inside the workspace is **not** gated under `ask`. Antigravity delegates write with Cascade's native file tools, not the `resolveInCwd`-confined KRA tools, so Cascade's workspace boundary is a Gemini delegate's only write confinement. Probe `write_to_file` / `replace_file_content` to `..`, an absolute path and another drive, in a chat cascade and a delegate cascade. If unconfined, open a follow-up card to route file writes through the delegate policy |
| E3 | Interactions | `deny-all` mode behaviour (`[DESCRIPTOR-ONLY]`) |
| E4 | Interactions | `stepIndex` in interaction answers is an absolute trajectory index (inferred, `AntigravityCascadeClient.ts:134`). Answer a WAITING step on a resumed, multi-turn cascade |
| F1 | Cancel | Cancel mid-tool: step statuses, and whether background tasks die (`killBackgroundTasks:true`) |
| F2 | Cancel | `LoadTrajectory` on a nonexistent or deleted cascade (never tested live, `AntigravityCascadeClient.ts:584`) |
| G1 | Subagents | Typed `invokeSubagent` / `systemMessage` step shapes vs the GENERIC-text fallback (`PROTOCOL.md` 228-238) |
| G2 | Subagents | Child completion message shape, and the subagent model label (placeholder vs `inherit`) |
| H1 | Prompt | Canary: is the appended system prompt (field 41) seen verbatim on turn 1 and on turn N? |
| H2 | Prompt | WS21-11 working rules: does the model stop polling and use `--yes` only when intended? Qualitative, 3 runs |
| I1 | Models | `GetAvailableModels` vs seeded keys. Confirm `gemini-3.7-flash-high` is retired. Per-model token ceilings |
| I2 | Drift canary | Re-assert the facts already `[LIVE]` so the battery doubles as a regression suite after Antigravity updates: required fields (`StartCascade` 400 without `source`/`trajectoryType`, send 500 without `requestedModel`), `completionConfigOverride.maxTokens` honoured while `maxOutputTokens` is ignored, cancel → `DONE` + `STOP_REASON_CLIENT_STREAM_ERROR`, the `ask` permission round-trip, server-initiated `SYSTEM_MESSAGE` re-invocation |
| J1 | Delegates | The delegate cascade path attaches no MCP (`runners.ts:986-1105`). Would delegates benefit from read-only Kleron tools (wiki/kanban read)? Measure with a read-digest task |
| K1 | Server lifecycle | Language server restart mid-session: csrf/epoch change (`endpointEpoch`), `AddTrackedWorkspace` re-registration, `LoadTrajectory` of a pre-restart cascade, owned-server recycle vs attached IDE hub |

## Done when

- Every row has a recorded result in the JSON file and in `PROTOCOL.md`.
- Every "improvement" verdict has its own follow-up card.
- `npm run probe:cascade` can be re-run as-is after an Antigravity update.

## Reference

- `src/main/adapters/antigravity/AntigravityCascadeClient.ts`: `startCascade`, `loadTrajectory`, `sendUserCascadeMessage`, `getCascadeTrajectorySteps`, `cancelInvocation`, `handleUserInteraction`
- `src/main/adapters/antigravity/AntigravityServerManager.ts`: `ensureRunning`, `discoverRunningHub`, `callRpc`
- `src/main/adapters/antigravity/AntigravityCascadeProtocol.ts`: `run` / `resume` / `consume`, the stall nudge
- `src/main/adapters/antigravity/session.ts`: `start`, `driveTurn`, `commonTurnParams`, `slog`
- `src/main/services/delegate/runners.ts`: `runAntigravityDelegate`, `policyShellInteractionHandler`
- Existing fakes to reuse: `fakeClient()` / `fakeClock` in `__tests__/cascadeProtocol.test.ts`, `fakeServer()` in `__tests__/cascadeClient.test.ts`
