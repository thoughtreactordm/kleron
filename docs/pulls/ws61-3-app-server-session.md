# Local Codex App Server session

WS61-3 · ws61/local-session · Codex App Server

## Summary

AgentSessionService accepts an injected Codex implementation. Production keeps exec. The experimental session initializes a dedicated stdio child and refuses sends, unsupported gate policies and approval grants. Sandboxed startup adds no writable Git roots. Keep Git snapshot and restoration scoped to individual turns when enabling dispatch.

## Files Changed

- AgentSessionService.ts and codex/session.ts expose the injection point and existing session entry.
- codex/appServerSession.ts owns startup, workspace binding and shutdown.
- codex/appServerRpc.ts handles bounded framing, correlation and denial.
- codex/__tests__/appServer.test.ts exercises fake children.

## Test Plan

23 tests passed across appServer.test.ts, session.test.ts and AgentSessionService.fallback.test.ts. Coverage includes split UTF-8, reversed replies, incoming ID collisions, approval denial, unknown methods, overflow, timeout, sanitized errors, exit, two workspaces and shutdown during credential issuance.

Live hook enforcement, sandbox and Git parity during actual turns remain unverified. Keep cutover blocked per spec-codex-app-server.

Kleron verification run `chk-mxtknfyd-6bbf5f` passed typecheck, lint and the full test suite after adding explicit return types to the test helpers.
