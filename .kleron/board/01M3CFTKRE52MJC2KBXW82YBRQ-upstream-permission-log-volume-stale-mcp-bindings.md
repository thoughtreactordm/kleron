---
taskId: 01M3CFTKRE52MJC2KBXW82YBRQ
title: >-
  upstream: permission log volume, stale MCP bindings, agentRuns eviction,
  login-shell PATH retries
status: in-review
priority: low
labels:
  - upstream
  - performance
  - memory
  - diagnostics
workstream: WS25
workstreamId: WS25-16
effort: medium
order: 5
created: '2026-09-25T14:34:34.624Z'
updated: '2026-11-29T19:51:33.857Z'
---
## Upstream (2026-11-29, branch `ws25/upstream-hygiene` off `0-28-2/integration`)

| # | Finding | Outcome |
|---|---------|---------|
| 1 | Permission log volume | **Fixed** (`2c70bfd1`). Dropped the `[ipc] respondToPermission reached` line. `respondToPermission` and `permission-gate` now log denials and rejections only. The current dev log is 4,859 lines with only 5 permission lines, so I couldn't re-measure the 64% figure. |
| 2 | MCP bindings never pruned | **No change: not a leak.** Every issuer revokes on stop, close or error: Claude on `close`/`error`/`stop`, per-turn CLIs on `stop` (and `start` stops any older session first), agy/kiro through `release`/`onSessionEnd`, terminals through `revokeByTerminal`. The renderer never calls `kleronMcp:issueSession`. The 95 vs 68 gap comes from counting across processes: a dev restart or kill skips `stopAll`, and the maps are per-process. `brandOf`/`modelOf` hold one short string per conversation started and are kept on purpose ("retained until the next start()"). `stopWhere` and `getAgent` read them after a session ends. |
| 3 | `agentRuns` not dropped on eviction | **No change: by design.** `agentRuns` is the project-wide Agents-panel ledger (`loadPersisted` on project open), not a cache of open chats. Dropping it on chat eviction would make runs disappear from the Agents panel until the project is reopened. |
| 4 | Login-shell PATH retried on failure | **Already fixed** (WS22). `resolveLoginShellPATH` caches the fallback PATH when the lookup fails. A TTL was not added: retrying would bring back the 5 s block. `resetLoginShellPATH` covers refreshes. |
| 5 | Uncapped one-shot child output | **Fixed** (`a983b3fc`). Stdout is capped at 32 MB; a run past the cap is killed and failed with a clear error, not truncated, because the parser needs the whole output. Stderr keeps a 64 KB head, since it is only ever quoted from its first 300 chars. |
| 6 | Composables after `await` in `App.vue` | **Already fixed.** `onMounted` captures the scope and app context and re-enters them through `inAppContext`. |
| 7 | Duplicated lists and builders | **7a moot:** `SettingsDelegatorRouter.vue`, `SettingsOuro.vue` and `SettingsRuntimeAdapter.vue` no longer exist. **7b/7c not done:** the `SEARCH_REGISTRY` restatement and the brand-grouped menu builders are a separate refactor and need their own card. |

Verification: `npm run lint` (0 errors, no warnings in touched files) and `npm run typecheck` both pass. The delegate and main-service vitest suites pass (896 tests). No test covers the stdout overflow path: `runOneShotCli` isn't exported and would need a fake CLI.

## Original findings (2026-09-25 review)

1. Permission logging fills the diagnostics log (`ipc/claudeStreamIpc.ts`, `ClaudeStreamSession.ts`).
2. MCP session bindings are never pruned (`KleronMcpService.bindings`, `AgentSessionService` `brandOf`/`modelOf`).
3. `evictStaleConversations` doesn't call `agentRuns.dropConversation`.
4. A failed login-shell lookup is retried on every call (`platform/environment.ts`).
5. Uncapped child output in `delegate/runners.ts` `runOneShotCli`.
6. Composables called outside setup in `App.vue`.
7. Duplicated brand labels, `SEARCH_REGISTRY`, and agent-menu builders.
