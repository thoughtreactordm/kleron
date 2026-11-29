---
taskId: 01M68342M6983AFVABVKS8VSWX
title: Probe agent sandboxing (native sandboxes + container/sbx stdio transport)
status: in-progress
priority: medium
labels:
  - sandboxing
  - probe
triageKind: suggestion
workstream: WS11
workstreamId: WS11-10
order: 3
created: '2026-10-31T04:22:41.023Z'
updated: '2026-11-29T20:36:05.120Z'
---
Probe that gates every runtime card in [[spec-agent-sandboxing]] (placeholder id SBX-1). Use a throwaway harness only (e.g. gitignored under `.claude/`, like [[live-gate-harness]]). No product code. The output is a "Probe findings" section in the spec, with the locked answers.

## Layer A: native sandboxes
1. **Claude:** confirm the `sandbox.*` keys (`enabled`, `filesystem.allowWrite`, `network.allowedDomains`, `failIfUnavailable`, `allowUnsandboxedCommands`) against code.claude.com/docs/en/settings#sandbox-settings. Confirm they apply per run through `--settings` inline JSON under `--input-format stream-json`, without touching any settings file.
2. **Codex:** `codex exec --json --sandbox workspace-write -c sandbox_workspace_write.writable_roots=["<repo>/.git"] -c sandbox_workspace_write.network_access=true` in a `.claude/worktrees/<id>` worktree. Does `git commit` succeed? Does `npm install` succeed? These are the WS24-9 objections ([[spec-experience-modes]]).
3. **Claude:** the same two checks with `allowWrite: ["<repo>/.git"]`.
4. **Cursor:** does the `agent` CLI have any sandbox flag? Record the version.
5. What happens on Linux when bubblewrap is missing? Record the exact error, for the notifyError copy.

## Layer B: execution targets
6. **Docker:** run `docker exec -i -w <cwd> <ctr> claude --input-format stream-json --output-format stream-json …` with the repo mounted at the same absolute path. Drive one full turn, including a tool call, with Kleron's NDJSON framing. Do the same for `codex exec --json`.
7. **Podman:** repeat check 6 with rootless Podman. Watch for UID mapping on files written into the worktree.
8. **MCP reachability:** from inside the container, reach a listener on the docker bridge gateway, both via `host.docker.internal` with `--add-host=…:host-gateway` and without it. Repeat with Podman's `host.containers.internal`.
9. **Docker Sandboxes (`sbx`):** can stdin be piped to the agent for stream-json (run or exec)? Is the workspace mounted at the same path? Can it reach the host gateway through its network proxy?
10. **Signals:** kill the `docker exec` client process. Does the agent inside die, or orphan? Try with and without `--init`.

## Done when
Every check has a recorded answer in the spec's "Probe findings" section. After that, a human reviews §3 decisions S1–S7. Only then is a dedicated workstream created and SBX-2 onwards cut. This card is parked in WS11 until that workstream exists.
