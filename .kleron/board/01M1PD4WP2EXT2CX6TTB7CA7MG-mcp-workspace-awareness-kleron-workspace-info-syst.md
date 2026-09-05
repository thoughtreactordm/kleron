---
taskId: 01M1PD4WP2EXT2CX6TTB7CA7MG
title: 'MCP workspace awareness: kleron_workspace_info + system-prompt steer'
status: in-review
priority: medium
labels:
  - workspace
  - mcp
  - agents
workstream: WS19
workstreamId: WS19-15
dependsOn:
  - 01M1PD2Z2FD5VCNHHB97P7EYQG
order: 1
created: '2026-09-04T14:28:46.401Z'
updated: '2026-09-04T23:18:12.707Z'
---
Agent PTYs still run in one directory — that is fine and expected. Breadth comes from the MCP layer instead.

## Two levers, both needed

**1. Capability — new tool `kleron_workspace_info`.** Returns the folder list with, per folder: absolute path, display name, whether it is the PM root, whether it is the active repo, git branch, dirty state, and its worktrees.

**2. Discoverability — `--append-system-prompt`.** A short workspace summary appended to every agent session, **combined with the existing steers** rather than replacing them (repeated flags combine).

The second lever is not optional. Opus ignores MCP tool descriptions and will otherwise just assume a single root — the tool alone will not get called. Codex obeys descriptions fine and gets both anyway.

## Deferred, on purpose

Workspace-relative path arguments (`folder:relative/path`) across every path-taking MCP tool. Absolute paths from `kleron_workspace_info` are sufficient and the validation surface is large. Revisit only if agents demonstrably struggle.

**File-overlap caution:** touches `src/main/ipc/` and the MCP service. Serialize against WS19-8/9/10/12.

## Verify

An agent asked "what folders are in this workspace" answers correctly **without being told the tool exists**. The steer does not clobber the existing appended prompts. `npm run lint && npm run typecheck`.

Spec §7 — `.kleron/wiki/spec-workspaces.md`
