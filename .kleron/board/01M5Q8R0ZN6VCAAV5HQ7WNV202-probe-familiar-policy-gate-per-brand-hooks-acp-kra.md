---
taskId: 01M5Q8R0ZN6VCAAV5HQ7WNV202
title: 'Probe: Familiar policy gate per brand (hooks, ACP, KRA)'
status: in-progress
priority: high
labels:
  - familiar
  - probe
  - security
workstream: WS31
workstreamId: WS31-1
effort: high
order: 3
created: '2026-10-24T15:33:52.243Z'
updated: '2026-10-24T16:03:07.079Z'
---
**Goal:** For each brand, prove that Familiar's PolicyGate can intercept a tool call and deny it before it runs. This must hold even when the user's own CLI settings would allow the call. This card gates P1. Spec: [[spec-familiar]] §5.7, D13, D14, D22.

### Scope
- **Claude, Codex, Cursor:**
  - Inject a per-run PreToolUse / beforeShellExecution hook that calls a stub gate (see [[cli-per-run-shell-hooks]]).
  - Show the hook can deny `git push`, `gh pr create`, an arbitrary shell command, and an MCP tool call by name (e.g. `mcp__claude_ai_Gmail__send_message`).
  - Confirm the denial message reaches the model.
- **Claude:**
  - Confirm the hook still fires when `~/.claude/settings.json` allows the command (e.g. `Bash(git push:*)`).
  - Confirm `can_use_tool` requests in `default` mode can be answered by a main-side handler instead of the renderer.
- **Codex:** check whether the exec sandbox already blocks network access (and so push), and confirm the hook still fires.
- **Kiro:** confirm ACP `session/request_permission` covers shell and MCP calls, and record what `autopilot` changes.
- **HTTP brands:** confirm the KRA tool loop and the delegate `commandPolicy` give a hook point before execution.
- **Antigravity:** one attempt. If no gate exists, record why it's excluded.
- **All brands:**
  - Measure the hook timeout per brand.
  - Confirm deny-and-continue (D14): the turn carries on after a denial instead of hanging.
  - Verify each brand's actual flags before using them (AGENTS.md: CLI flags are brand-specific).

### Output
- Add a "Probe findings: gate" section to [[spec-familiar]] with a table per brand: interception point, what the gate can see (tool name, args, cwd), deny behavior, timeout, caveats.
- Write the confirmed launch brand list (D22).
- Throwaway harness code is fine (a test or a script). No production code.

### Verify
- Findings are written into the spec and the user has reviewed them before P1 cards are cut.

### Lifecycle / sign-off
Push → in-review.
