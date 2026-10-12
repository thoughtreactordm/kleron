---
taskId: 01M3YNZ3NH50H9G1RE0ZWJ1D6A
title: 'cascade: share policy, redaction and turn-settle helpers with the Kiro adapter'
status: backlog
priority: low
labels:
  - antigravity
  - cascade
  - kiro
  - refactor
workstream: WS21
workstreamId: WS21-34
workstreamDependsOn:
  - WS28
effort: medium
order: 143
created: '2026-10-02T16:08:13.232Z'
updated: '2026-10-02T16:08:13.232Z'
---
**Michael's Kiro adapter (WS28) has helpers that don't depend on ACP, and Cascade has its own versions of some of them. Share them, per the AGENTS.md "lean on existing patterns" rule.**

Candidates in `src/main/adapters/kiro/` on `0-26-0/integration`:

- **`executionPolicy.ts`.** `evaluateKiroExecution` checks reads, writes and shell commands against the allowed roots. It rejects NUL bytes, traversal and symlink escapes. `KiroApprovals` makes "allow once" last one turn and "allow always" last the session, and approving `ls` doesn't approve `ls && rm -rf`.
- **`kiroProcess.ts`.** `redactKiroStderr` scrubs URLs, JWTs, tokens and credentials before logging.
- **`events.ts`.** `settleKiroTurn` guarantees every card settles exactly once when a turn ends, and `displayPath` and `changedRegion` trim diff cards.

## Work

- Compare each helper with its Cascade counterpart: the delegate `writeGuard.ts` and command policy, Cascade's logging, and `AntigravitySession`'s turn-end handling.
- Where both do the same job, move one version to a shared module, for example `src/main/adapters/shared/`, and use it from both adapters. Keep brand-specific rules inside each adapter.
- Don't merge anything that only looks similar. List those cases and close them.

## Test

The existing Kiro and Cascade suites pass unchanged. Any behaviour that differed between the two is either kept per adapter or covered by a new shared test.

## Note

Start after WS28 has merged to `main`, so this doesn't fork Michael's in-flight work.
