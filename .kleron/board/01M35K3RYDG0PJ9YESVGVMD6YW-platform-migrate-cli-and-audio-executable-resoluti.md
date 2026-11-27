---
taskId: 01M35K3RYDG0PJ9YESVGVMD6YW
title: 'platform: migrate CLI and audio executable resolutions to unified resolver'
status: todo
priority: high
labels:
  - platform
  - adapters
  - infra
workstream: WS22
workstreamId: WS22-3
effort: medium
order: 5
created: '2026-09-22T22:17:19.556Z'
updated: '2026-11-10T22:10:37.533Z'
---
## Status (2026-11-27 hygiene pass)

**Already landed (PR #91):** `resolveExecutable` in `src/main/platform/executable.ts`. `TerminalManager.ts` uses it and has no inline `win32` checks left.

**What's left:** replace the inline platform ternaries with `resolveExecutable`:
- `adapters/codex/session.ts` (`codex.cmd` vs `codex`)
- `services/CapabilityService.ts` (`CODEX_CMD`)
- `services/speech/whisperPaths.ts` and `services/speech/piperPaths.ts`. Bundled binary paths may justify keeping an explicit suffix; if so, say why in a comment.
- the binary lookup in `services/McpLibraryService.ts`

Migrate all scattered binary lookups (`CapabilityService.ts`, `McpLibraryService.ts`, `codex/session.ts`, `whisperPaths.ts`, `piperPaths.ts`) away from ternary expressions like `process.platform === 'win32' ? 'codex.cmd' : 'codex'` to use `resolveExecutable()`.
