---
taskId: 01M3WX39FX5D1HCVEH6DXC08SC
title: >-
  Kiro integration hardening + signoff: verification matrix, cross-platform
  spawn, redaction, process cost, regression
status: in-progress
priority: medium
labels:
  - kiro
  - acp
  - qa
  - human-in-the-loop
workstream: WS28
workstreamId: WS28-10
dependsOn:
  - 01M3WX1FD4798DM8KM98R7832P
  - 01M3WX1SX1H85SH3E95VFT9C0Q
  - 01M3WX25TM5RE2X8P9AV1FS16X
  - 01M3WX2GY2EN4334ZBCJ0MRN73
  - 01M3WX2YGBPHQ6METZNRJDNCSD
effort: high
order: 55
created: '2026-10-01T23:34:21.434Z'
updated: '2026-10-02T02:46:49.493Z'
---
**Goal:** Run the spec's full verification matrix against a live account, close the remaining cross-cutting gaps, and confirm the existing brands haven't regressed. Spec: [[kiro-cli-acp-integration]] § Verification matrix, KIRO-8.

### Scope
- **Verification matrix (all sections in the spec):**
  - availability/setup: absent / old / signed-out / authenticated, plus capability refresh
  - conversation lifecycle, including two concurrent chats in different worktrees
  - rich event parity
  - permission/policy
  - MCP
  - regression for Claude, Codex/Cursor, Antigravity and HTTP-agentic
- **Cross-platform spawn:** macOS (GUI-launched PATH), Linux, Windows shim resolution via the WS22 helpers. Mark any platform that can't be tested as unverified rather than claiming it.
- **Diagnostics redaction audit:** grep the `KiroAcpSession` logs from a full session for tokens, OAuth URLs, emails, env maps and absolute home paths in permission metadata.
- **Process cost:** measure RSS and cold-start per Kiro process (KAS is a Node server that also loads the user's global MCP servers and powers). Check that idle reap and WS20-10 LRU eviction keep the steady-state process count bounded with several Kiro chats. Record the numbers in the spec.
- **Privacy:** confirm the WS28-1 decision on `contentCollection` / remote sessions is implemented, or documented as Kiro's own default.
- **Docs:** a user-facing Kiro section (install, `kiro-cli login`, V3 requirement, what Kleron does and doesn't manage). Link it from `kleron-overview`. Reconcile the spec with what was built (`doc-refine`).
- **Standing policy check:** palette entries, settings UI and search entries, and tier declarations are all present.

### Usage: per-turn credits + plan allotment (added 2026-10-01)
Kiro meters in **credits**, not tokens or rolling 5h/7d windows. Two sources:
- **Per-turn credits (ACP stream).** `session_info_update` → `_meta.kiro.kind: "turn_completion"` carries `promptTurnSummaries[{ unit: "credit", usage, usedTools }]`. Aborted turns still bill. Add brand-neutral credit fields to `agent:usage` (turn + session total + unit — not `costUsd`), map them in `src/main/adapters/kiro/events.ts`, and show them in the chat usage HUD next to the context-percent bar.
- **Plan allotment (account level).** `kiro-cli chat --no-interactive /usage` prints the plan, reset date and credits used of the allotment (backed by AWS `GetUsageLimits`) without a model call. Add a `kiroUsage.ts` fetcher to `ProviderUsageService` that parses it into a `ProviderUsageSnapshot` (allotment window + credits + plan name). Go through kiro-cli rather than the API so Kleron never touches Kiro tokens (spec locked decision #1, `--auth-method=cli`). Poll on activity plus a slow interval, never tight: each fetch spawns a process.
  - Free-plan format verified: `Estimated Usage | resets on 2026-11-01 | KIRO FREE` / `Credits (4.31 of 50 covered in plan), 8.6%`.
  - Enterprise uses a 30-day allotment, with `used (N days left)` and `Additional credits:` variants in the binary. Needs a pasted real sample as a fixture before the rolling-window and overage handling counts as verified.
  - Parse failures surface as a snapshot `error`, never as wrong numbers.

### Verify
- Every matrix row passes or is explicitly marked unverified, with a reason.
- Kiro HUD shows per-turn/session credits; the usage popover shows the plan allotment, reset and plan name; parser unit tests cover the free and enterprise formats.
- Full `npm run lint && npm run typecheck` and the full vitest suite green after all WS28 merges (AGENTS.md § Parallel Execution).

### Lifecycle / sign-off
Push → in-review. Needs human signoff on the matrix.
