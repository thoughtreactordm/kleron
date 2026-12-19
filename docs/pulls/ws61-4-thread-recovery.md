# Codex conversation and thread recovery

WS61-4 · ws61/thread-recovery · Codex App Server

## Summary

The experimental adapter binds a conversation to the acknowledged thread and checks stored history before resuming. A missing, busy or mismatched thread blocks dispatch. After connection loss the outcome stays uncertain until the user checks history. No prompt is replayed. Production continues to use exec.

## Files Changed

- appServerSession.ts and appServerRpc.ts correlate replies and completions, publish journal events and bracket sends with Git protection.
- perTurnCliSession.ts shares mode context and lets App Server skip exec parser lifecycle events.
- streamIngest.ts pauses queued OpenAI messages on turn errors, including exec errors.

## Test Plan

21 tests passed across appServer.test.ts and chat.queue.test.ts. Fake children cover concurrent chats, legacy resume, a restart using the saved ID, missing history, stale and duplicate completions, and child loss. Reload coverage inspects the real TurnJournal snapshot. The store test checks queued work remains paused.

The full local suite passed 7,392 tests with 10 skipped. Typecheck passed. Lint reported 39 warnings and no errors.

Live Codex and an Electron window reload remain unverified. Response text and native interruption belong to WS61-5. Keep production cutover gated.
