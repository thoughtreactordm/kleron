---
taskId: 01M8MPEHVCB6PB858B76CVDYAP
title: 'Native sandbox setting, mode defaults and the can''t-start refusal'
status: backlog
priority: medium
labels:
  - sandboxing
  - settings
workstream: WS44
workstreamId: WS44-1
order: 56
created: '2026-11-29T22:22:44.074Z'
updated: '2026-11-29T22:22:44.074Z'
---
Spec: [[spec-agent-sandboxing]] §4.3 (SBX-4). Foundation for the brand cards.

- `agents.sandbox.native: boolean` in `src/shared/settings/schema.ts`. Tier `{ values: { lite: true, nimble: true } }`, off in Advanced. Add a Tier decisions row in [[spec-experience-modes]].
- Fold the existing `chat.codexSandbox` into it with a migration: a stored `true` carries over. The key stays hidden so stored values still load, like the retired `chat.cursorSandbox`.
- Agents settings tab: the switch plus a per-brand line. Claude and Codex are supported; Cursor ("its `--force` turns the sandbox off"), Kiro and HTTP-agentic ("Kleron runs their tools") and Antigravity are not.
- Refusal when the sandbox can't start. Claude exits 1 with `sandbox required but unavailable: … dependencies are missing: bubblewrap (bwrap) not installed, socat not installed` (§8 A5). Turn that into an actionable `notifyError` naming the packages (Arch `bubblewrap socat`, Debian/Ubuntu `apt install bubblewrap socat`, Fedora `dnf install bubblewrap socat`), with a Copy command action. Never fall back to an unsandboxed run.
- Command palette entry to toggle it (standing policy).

Done when: the setting exists with mode defaults, `__tests__/modes.test.ts` passes, the tab shows per-brand support, and a missing dependency produces the toast instead of a silent run.
