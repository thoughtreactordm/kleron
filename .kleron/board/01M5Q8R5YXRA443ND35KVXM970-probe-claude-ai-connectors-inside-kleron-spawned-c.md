---
taskId: 01M5Q8R5YXRA443ND35KVXM970
title: 'Probe: claude.ai connectors inside Kleron-spawned Claude sessions'
status: in-progress
priority: medium
labels:
  - familiar
  - probe
  - connectors
workstream: WS31
workstreamId: WS31-2
effort: medium
order: 1
created: '2026-10-24T15:33:57.339Z'
updated: '2026-10-24T16:53:38.112Z'
---
**Goal:** Confirm that Familiar's personal-ops runs can use the user's claude.ai connectors (Gmail, Calendar, Drive, Notion) inside a Claude session that Kleron starts. Spec: [[spec-familiar]] D8, §7, P4.

### Scope
- Start a Claude stream session the way `ClaudeStreamSession` does, with Kleron's `--mcp-config`. Try it with and without `--strict-mcp-config`, list the available tools, and record whether the `mcp__claude_ai_*` tools appear.
- Repeat the check through `LocalAgentExecutor`: main process only, no renderer.
- Confirm that a read call works (e.g. list today's calendar events), and that a send call shows up by tool name at the hook from WS31-1.
- Check whether Codex, Cursor or Kiro expose any equivalent connectors, and record "none" if not.
- Record what an unattended run sees when a connector's auth has expired or been revoked, and how Familiar should surface that.

### Output
- Add a "Probe findings: connectors" section to [[spec-familiar]]: which flags keep the connectors, which brands have them, the tool names to classify in §6, and how auth failures look.

### Verify
- Findings are written into the spec and the user has reviewed them.

### Lifecycle / sign-off
Push → in-review.
