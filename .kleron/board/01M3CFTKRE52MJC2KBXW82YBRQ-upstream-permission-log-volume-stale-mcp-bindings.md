---
taskId: 01M3CFTKRE52MJC2KBXW82YBRQ
title: >-
  upstream: permission log volume, stale MCP bindings, agentRuns eviction,
  login-shell PATH retries
status: todo
priority: low
labels:
  - upstream
  - performance
  - memory
  - diagnostics
workstream: WS25
workstreamId: WS25-16
effort: medium
order: 22
created: '2026-09-25T14:34:34.624Z'
updated: '2026-11-10T22:10:37.771Z'
---
## Status (2026-11-27 hygiene pass)

**Status:** item 4 has changed partly. `platform/environment.ts` now caches a failed login-shell PATH lookup, so the per-call retries are gone, but there is no short TTL. Items 1, 2, 3 and 5 are still open: the permission log lines in `claudeStreamIpc.ts` and `ClaudeStreamSession.ts`, MCP bindings pruned only on revoke in `KleronMcpService.ts`, `evictStaleConversations` not calling `agentRuns.dropConversation`, and uncapped `stdout +=` / `stderr +=` in `delegate/runners.ts`. Items 6 and 7 were not re-checked.

**For Michael.** These findings are in his code. They came from the 2026-09-25 review and are listed here for his decision; they aren't Stephen's to change unilaterally.

## Findings

1. **Permission logging fills the diagnostics log.** `ipc/claudeStreamIpc.ts:41` (`[ipc] respondToPermission reached`) and `ClaudeStreamSession.ts:470,494` (`slog('respondToPermission')`) produce about 6,000 of 9,409 lines, **about 64% of `diagnostics.jsonl` (≈1.2 MB of 2.5 MB)** over 9 days. About 1,200 of those came from a single conversation, which looks like auto-approval traffic rather than one line per user decision. Suggested fix: drop the IPC line, and log decisions only at debug level or only when they're rejected.
2. **MCP session bindings are never pruned.** The log shows 95 `session-issued` against 68 `session-revoked`. `KleronMcpService.bindings`, and `AgentSessionService`'s `brandOf` / `modelOf`, are never cleaned up for sessions that end without a revoke.
3. **`agentRuns` has the same eviction gap as the subagent-history card.** `evictStaleConversations` (`stores/chat.ts:2310`) doesn't call `agentRuns.dropConversation` (`agentRuns.ts:289`). Fix it alongside the WS25 subagent-history card.
4. **A failed login-shell lookup is retried on every call.** `resolveLoginShellPATH` (`platform/environment.ts:55-76`; moved there by Stephen, logic is Michael's) caches only success. A slow or failing login shell then blocks each caller for up to 5 s: Claude, delegate, terminal, capabilities and others. On macOS, `dscl` has no timeout. It's a no-op on Windows. Cache failures too, with a short TTL.
5. **Uncapped child output.** `delegate/runners.ts:544-549` `runOneShotCli` builds the child's stdout and stderr with `+=` and no cap, for the life of the run.
6. **Composables called outside setup.** `App.vue:381-405` calls `useThemeSync()` and the `use*Commands()` family after an `await` in `onMounted`. That produces the 557 `inject()` and 92 `onScopeDispose()` warnings: a fixed burst of about 8 per page load. It's harmless but noisy; call them before the first `await`.
7. **Duplicated lists and builders.**
   - Brand labels are hand-rolled in `SettingsDelegatorRouter.vue:467-475`, `SettingsOuro.vue:179` and `SettingsRuntimeAdapter.vue:327`, and they disagree with `shared/agentBrands.ts` ("Antigravity" vs "Google").
   - `useSettingsSearch`'s `SEARCH_REGISTRY` restates `shared/settings/metadata.ts`.
   - The brand-grouped agent-menu builders are repeated in 5 components.

## Verification

For each item Michael accepts: `npm run lint && npm run typecheck`. For item 1, re-run the log aggregate and confirm permission lines drop below 10% of the log.

Report: the "Upstream" table.
