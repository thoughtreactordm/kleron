---
taskId: 01M8MPEVZQT6745X9DG3D5PRP7
title: 'Claude native sandbox via inline --settings, with host prompts (S10)'
status: backlog
priority: medium
labels:
  - sandboxing
  - claude
workstream: WS44
workstreamId: WS44-2
dependsOn:
  - 01M8MPEHVCB6PB858B76CVDYAP
order: 57
created: '2026-11-29T22:22:54.453Z'
updated: '2026-11-29T22:22:54.453Z'
---
Spec: [[spec-agent-sandboxing]] §4.1, §8 A1/A3/A5, S10 (SBX-2).

- When `agents.sandbox.native` is on, `ClaudeStreamSession` adds `--settings '{"sandbox":{…}}'` (inline JSON, no file written anywhere) with `enabled: true`, `failIfUnavailable: true` (mandatory: without it Claude runs unsandboxed with only a stderr warning), `allowUnsandboxedCommands: false`, `autoAllowBashIfSandboxed: true`, and `filesystem.allowWrite: ["~/.npm"]` (npm installs fail with EROFS otherwise). Git in worktrees needs no extra path: Claude opens the shared `.git` and keeps hooks and config read-only.
- **S10:** no `strictAllowlist`. An unlisted host arrives as `can_use_tool` with `tool_name: "SandboxNetworkAccess"` and `input.host`. Show it as a permission card naming the host. Auto mode must **never** approve it on its own, and a Familiar run denies it. "Allow for this chat" remembers the host for the session.
- Verify on a resumed session too: `--settings` is per spawn.
- Probe harness to reuse: `.claude/sbx-probe/claude-turn.mjs`.

Done when: in a `.claude/worktrees/<id>` worktree, a sandboxed Claude chat can `git commit` and `npm install`, can't write outside the worktree, prompts for an unlisted host, and Auto mode leaves that prompt to you.
