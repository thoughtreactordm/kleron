# Stream Codex replies and control active turns

WS61-5 · ws61/live-turns · Codex App Server

## Summary

The experimental session scopes output to the acknowledged thread, turn, item and summary index. Completion adds missing text or corrects an existing segment. Interrupt keeps the session busy until completion. Familiar can recover a rejected steer in queue order before the turn ends. Production still uses exec and retains its existing capability flags.

## Files Changed

- appServerSession.ts handles notifications, native steering and interruption.
- streamEvents.ts, chat.ts and streamIngest.ts carry and reconcile text segments.
- AgentSessionService.ts and LocalAgentExecutor.ts route asynchronous refusal and reconcile run output.

## Test Plan

78 tests passed across appServer.test.ts, chat.ingestion.test.ts, chat.queue.test.ts and LocalAgentExecutor.test.ts. Fake RPC frames cover early and late output, retry warnings, snapshot suffixes and corrections, duplicate completion, stop during send and rejected steering. The renderer harness verifies one persisted answer. The executor test verifies fallback ordering.

Live Codex and Electron interaction remain unverified.
