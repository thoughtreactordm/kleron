---
taskId: 01M8MPF16R2V94ZTNSPX4A58RG
title: 'Codex sandbox on the shared setting, plus the npm cache'
status: backlog
priority: medium
labels:
  - sandboxing
  - codex
workstream: WS44
workstreamId: WS44-3
dependsOn:
  - 01M8MPEHVCB6PB858B76CVDYAP
order: 58
created: '2026-11-29T22:22:59.799Z'
updated: '2026-11-29T22:22:59.799Z'
---
Spec: [[spec-agent-sandboxing]] §4.1, §8 A2, S9 (SBX-3).

Already landed in WS11-10 (`ws11/cli-sandbox-flags`): `codexGitWritableRoots` (the shared and the worktree git dir; squad worktrees excluded) and the S9 guard (`src/main/git/gitConfigGuard.ts`, run around each sandboxed turn by `CodexExecSession.beforeSpawn`/`afterTurn`; `core.fsmonitor=false` on all of Kleron's git).

This card:
- Read `agents.sandbox.native` instead of `chat.codexSandbox` (migrated by the settings card).
- Add `~/.npm` (or `$npm_config_cache`) to `writable_roots`.
- Network: `sandbox_workspace_write.network_access` follows the native-sandbox network choice. Codex's is all or nothing, and npm hangs without it.
- Squad worktrees: decide whether a squad Codex job may commit sandboxed. Today it gets no git roots, because its git dir holds the Familiar's pre-push hook.

Done when: a sandboxed Codex chat in a worktree can `git commit` and `npm install`, a planted `core.fsmonitor` or hook is undone with a toast, and the old setting's users keep their choice.
