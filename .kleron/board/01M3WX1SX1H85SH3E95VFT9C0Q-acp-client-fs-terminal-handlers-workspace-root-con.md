---
taskId: 01M3WX1SX1H85SH3E95VFT9C0Q
title: >-
  ACP client fs/* + terminal/* handlers: workspace-root confinement,
  session-owned terminal registry, command gate
status: in-review
priority: high
labels:
  - kiro
  - acp
  - security
  - main-process
workstream: WS28
workstreamId: WS28-6
dependsOn:
  - 01M3WX130JPF24032S4EJ1QPCP
effort: high
order: 1
created: '2026-10-01T23:33:32.701Z'
updated: '2026-10-02T01:18:20.105Z'
---
**Goal:** When Kiro asks the client to read or write files or run commands, Kleron does it inside the allowed roots and under its command policy. **Implement only what WS28-1 proved Kiro uses.** If the probe locked the "Kiro-native execution" path, this card shrinks to `fs/read_text_file` confinement (if used), and enforcement moves to WS28-7. Advertise in `initialize` only the client capabilities that are fully implemented. Spec: [[kiro-cli-acp-integration]] § Client-vended filesystem and terminal operations, KIRO-4.

### Scope
- **Allowed roots** (the spec left this open): the conversation's resolved cwd (worktree included), plus the other WS19 workspace roots **only if** they are also sent as `additionalDirectories`. One helper decides this, and both the fs and terminal handlers use it. Record the rule in the spec.
- `src/main/adapters/kiro/clientTools.ts`:
  - `fs/read_text_file` / `fs/write_text_file`: resolve against allowed roots and reject traversal and symlink escape. Writes happen in main; Kiro's own diff/tool notifications drive the UI.
  - `terminal/create`:
    - validate the absolute cwd against allowed roots
    - rebuild a displayable command from argv
    - run `src/main/services/delegate/commandPolicy.ts`
    - spawn via the shared helpers into a **session-owned** terminal registry
    - a policy denial returns an error to Kiro and never spawns
  - `terminal/output` / `wait_for_exit` / `kill` / `release`: operate only on terminals owned by the calling session. Cap retained output (truncate with a marker). Always reap.
- Hook into `KiroAcpSession` stop, cancel and crash so every client terminal is killed and released.
- Never log full env maps or unredacted command secrets.

### Tests
- traversal and out-of-root cwd rejected; symlink escape rejected
- a denied command never spawns
- compound/argv behavior matches the command-policy decision
- terminals are inaccessible across sessions
- output cap
- all children reaped on stop/crash (fake ACP agent)

### Verify
- Live: Kiro runs `ls` (allowed), and a policy-denied command is refused with a visible reason. A write outside the worktree is rejected.
- `npm run lint && npm run typecheck` + vitest green.

### Parallelization
Shares the execution-policy boundary with WS28-7. Agree on one `evaluateKiroExecution()` helper owned by **this** card before running both in parallel, or serialize them.

### Lifecycle / sign-off
Push → in-review. Needs human security review.
