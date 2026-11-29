---
taskId: 01M35K3RYDG0PJ9YESVGVMD6YW
title: 'platform: migrate CLI and audio executable resolutions to unified resolver'
status: in-review
priority: high
labels:
  - platform
  - adapters
  - infra
workstream: WS22
workstreamId: WS22-3
effort: medium
order: 2
created: '2026-09-22T22:17:19.556Z'
updated: '2026-11-29T19:39:00.867Z'
---
## Status (2026-11-29 re-scope)

**Already landed (PR #91):** `resolveExecutable` / `resolveSpawnTarget` in `src/main/platform/executable.ts`. Already used by `TerminalManager.ts`, `SearchService.ts`, `agyApiAuth.ts`, `familiar/upkeep/exec.ts` and `shells.ts`.

**Done since:** `McpLibraryService.ts` spawns the bare name `codex` through `resolveSpawnTarget`, which walks PATHEXT so both `codex.cmd` and `codex.exe` resolve. Its remaining `win32` check is path normalisation, not a binary lookup, so leave it.

## What's left

Replace the inline platform ternaries:
- `src/main/adapters/codex/session.ts:30`: `command = process.platform === 'win32' ? 'codex.cmd' : 'codex'`. Use the bare name and resolve the way `McpLibraryService` does, since the ternary misses a standalone `codex.exe`.
- `src/main/services/CapabilityService.ts:36`: `CODEX_CMD`. The file already imports `resolveExecutable`, so only the constant is left.
- `src/main/services/speech/whisperPaths.ts:32` (`whisper-cli.exe`) and `src/main/services/speech/piperPaths.ts:38` (`piper.exe`). These are bundled-binary paths, not PATH lookups, so an explicit suffix may be the right call. If you keep it, say why in a comment.
