---
taskId: 01M3WX39FX5D1HCVEH6DXC08SC
title: >-
  Kiro integration hardening + signoff: verification matrix, cross-platform
  spawn, redaction, process cost, regression
status: todo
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
updated: '2026-10-01T23:34:21.434Z'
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

### Verify
- Every matrix row passes or is explicitly marked unverified, with a reason.
- Full `npm run lint && npm run typecheck` and the full vitest suite green after all WS28 merges (AGENTS.md § Parallel Execution).

### Lifecycle / sign-off
Push → in-review. Needs human signoff on the matrix.
