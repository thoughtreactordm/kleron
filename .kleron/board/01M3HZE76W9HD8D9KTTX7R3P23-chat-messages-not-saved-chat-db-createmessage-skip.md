---
taskId: 01M3HZE76W9HD8D9KTTX7R3P23
title: >-
  Chat messages not saved: "[chat-db] createMessage skipped — conversation
  missing"
status: triage
priority: medium
labels:
  - bug
  - chat
  - persistence
  - production-only
triageKind: bug
order: 0
created: '2026-09-27T17:43:37.948Z'
updated: '2026-09-27T19:20:00.000Z'
---
Found in prod-build QA (B0 main 0.23.2, 2026-09-27). Diagnostics: `%APPDATA%/Kleron/logs/diagnostics.jsonl`; the findings were checked against the log by a second model. (It was requested as gemini-3.8-high, but the log shows Antigravity fell back to `gemini-3.8-flash-high`.)

### Symptoms
In S3, the main-process console repeatedly logged `[chat-db] createMessage skipped — conversation missing: 56a86056-08c2-4f67-8e50-0fb8f880b712` after each user turn and each result. Messages for that conversation are probably not being saved.

### Evidence
- The lines appear only in the tester's console output. **They are not in `diagnostics.jsonl`**, so this log gives no timing or context for them.
- Possible lead, not confirmed: the diagnostics log shows DB migrations `001_init.sql` to `013_subagent_runs.sql` running at `17:14:13Z`, in the same process where the errors happened. Conversation `56a86056` was first spawned at `17:05:24Z` in an earlier process. The profile was also recently backed up or reset (`%APPDATA%/Kleron.backup-2026-09-27`). Check whether the conversation row lives in a different DB, or was never inserted, when a stream session is resumed.
  - Caution (2026-09-27, B2 preview log): a full `001`–`013` migration run is normal on first use of any project. Chat DBs are per project (`<userData>/chat/<project hash>/chat.db`), and one launch showed two complete runs: one at startup and one when a project was opened. So "migrations ran again" alone doesn't mean a DB was reset. It does support the different-DB idea: if the conversation was created while one project (or no project) was active and messages were written after the active project changed, they would land in another project's DB. PR 111's workspace-mirror fix (`eda1e2ac`) fixed a similar stale-project split for worktrees (01M3HZE76T), so retest this on B2. Check which project hash `56a86056` was created under versus written to.

### Why the log is silent (verified 2026-09-27 19:15Z)
- The full B0 log contains `createMessage skipped` **0 times**. That's because the message is written with `console.debug` (`src/main/services/ChatDatabase.ts:379`), and the diagnostics console tee doesn't record debug. The tester's lines came from stdout.
- Fix in progress on branch `fix/diagnostics-gaps` (from `feat/ws25-0-24`): the skip moves up to `console.warn` so it reaches `diagnostics.jsonl` with a timestamp. The next QA run should then be able to line the skips up with `setPermissionMode`/`spawn`/`result` events and the 17:14:13Z migration run.
- Same S3 run as the wrong-root worktree bug (01M3HZE76T…), but a different conversation: that bug is on `b7f88b3f`, this one on `56a86056`. A shared cause is possible but unconfirmed.

### Acceptance
- [ ] Root cause found: why the conversation row is missing when messages arrive.
- [ ] The conversation row is created or upserted before the first `createMessage`.
- [ ] `[chat-db]` warnings are sent to `diagnostics.jsonl`.
