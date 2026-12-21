# Codex approvals and advisory plans

WS61-7 · ws61/approvals-plan · Codex App Server

## Summary

The experimental session routes command and file approvals through the conversation’s existing broker slot. Only an explicit one-time choice can approve an escalation. Auto and advisory Plan use the never policy. Plan review remains with Kleron MCP. Production still uses exec, and sessions requiring an unverified tool gate or permission handler still refuse to start.

## Files Changed

- appServerRpc.ts, appServerSession.ts and activity.ts handle scoped decisions, cancellation, draft text and checklist updates.
- requestKleronDecision.ts, KleronMcpInteractionBroker.ts and claudeStreamIpc.ts prevent stale native replies from becoming user turns.
- AgentSessionService.ts and streamIngest.ts restore the current live card separately from journal history. permissions.ts syncs mode changes and excludes escalation from automatic approval. checklist.ts recognizes inProgress.

## Test Plan

101 tests passed across appServer, AgentSessionService.journal, KleronMcpInteractionBroker, chat.conversations, chat.selection and chat.checklists. Changed-file ESLint and git diff --check passed. Coverage includes concurrent conversations sharing an RPC number, wrong-owner replies, deny, server expiry, Stop followed by late approval, reload deduplication, plan revisions, execution and an out-of-root file request.

Linux codex-cli 0.179.0 ran in fresh temporary directories with isolated HOME and CODEX_HOME and a loopback Responses provider. A synthetic exec_command requested escalation for touch marker in a workspace-write thread with on-request turn approval. The marker appeared only with accept. Both decline and cancel left it absent. This tested the CLI directly. The adapter tests use fake stdio. Live file approvals, Electron and production routing remain unverified. Full project checks run at review.
