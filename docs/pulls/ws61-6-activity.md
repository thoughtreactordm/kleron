# Normalize Codex App Server activity

WS61-6 · ws61/activity · Codex App Server

## Summary

The experimental session pairs activity by conversation, thread, turn and item. Each confirmed file operation has its own card. Failed edits and turn diff previews stay out of the changed-file handoff. Known child messages go to the child task. Production continues to use exec.

## Files Changed

- activity.ts lines 31–205 normalizes progress, command output, MCP errors, search, file operations and child states.
- appServerSession.ts lines 250–325 and 403–424 route snapshots and emit the file handoff.
- streamEvents.ts, TurnJournal.ts, stdoutParser.ts and streamIngest.ts carry bounded progress through reloads.
- useSubagentSpecs.ts and useSubagentStatus.ts identify Codex children and suppress parent model fallback.

## Test Plan

85 targeted tests passed across appServer.test.ts (12), chat.ingestion.test.ts (28), TurnJournal.test.ts (15), useSubagentSpecs.test.ts (14) and useSubagentStatus.test.ts (16). Changed-file ESLint and git diff --check passed.

Fake RPC replay produced 11 paired calls, three successful file operations and one failed edit. It covered interleaved command output, clipping, structured MCP failure, search, a diff preview and child completion. The renderer harness verified one persisted call and result after progress replay. Live Codex, Electron and a SQLite restart were not exercised. Full checks run at review.
