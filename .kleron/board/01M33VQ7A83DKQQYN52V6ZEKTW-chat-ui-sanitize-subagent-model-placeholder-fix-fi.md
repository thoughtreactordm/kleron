---
taskId: 01M33VQ7A83DKQQYN52V6ZEKTW
title: >-
  Chat UI: Sanitize subagent model placeholder, fix file link URL decoding &
  waiting bar cleanup
status: done
priority: high
labels:
  - renderer
  - chat
  - ui
  - editor
workstream: WS21
workstreamId: WS21-6
order: 18
created: '2026-09-22T06:09:16.609Z'
updated: '2026-09-23T15:10:12.564Z'
---
**Target Files:**
- `src/renderer/src/components/chat/ChatSubagentCard.vue`
- `src/renderer/src/components/chat/ChatWaitingBar.vue`
- `src/renderer/src/utils/resolveProjectFilePath.ts`
- `src/renderer/src/composables/useEditorPanel.ts`
- `src/renderer/src/stores/chat.ts`

### Findings Covered
- [x] **U-01 (High) [Completed in 856db807]:** Subagent card displays raw `MODEL_PLACEHOLDER_M318` token instead of the resolved model name. Added reverse lookup via `AntigravityServerManager.shared().resolveDisplayNameSync()` to resolve server enums back to human labels upon child task creation.
- [x] **U-02 (High) [Completed in 3bced2be]:** File links in chat containing spaces (e.g. `Software Dev`) fail to open in EditorPanel, throwing unhandled rejections: `Error: File not found: ...\20Dev\Workspace\...`. URL-encoded paths (`file:///.../Software%20Dev/...` or `file:///.../Software Dev/...`) are properly decoded in `markdownFileRef.ts` and intercepted in `useFileRefPreview.ts` to open in EditorPanel cleanly.
- [x] **U-03 (Medium) — ALREADY CORRECT, guarded by test in a289da1a.** The stated cause did not hold up: `startAgentMessage` (`chat.ts:1499`) already clears `backgroundWaitTasks`, and every renderer send path calls it immediately before `claudeStreamSendUser` — `Chat.vue`'s send (1844) and retry (1318), and `useKickoff`'s spec (665) and card (993) kickoffs. `Chat.vue` binds `parked` to `convWaitingTasks.length > 0`, so the "Waiting on N" headline is already gone by the time the new turn opens its bubble.
  What stays visible afterwards is the fallback to `convRunningTasks` reading "N subagents running" — and that is accurate, not stale: a parked restart deliberately leaves genuinely-running subagents running (`session.ts`, `restart-while-parked`). No code change; `chat.waitingBar.test.ts` locks the clearing, the session-end clear, and per-conversation isolation.
- [x] **U-04 (High) [Completed in dd001184]:** Fable 5.1 badge appearing after dev reload due to un-metered fallback and dynamic model catalog race. Ordered metered models last in `PHASE1_AGENTS`, filtered for non-metered agents in `defaultAgent`, synthesized provisional `AgentConfig` for `antigravity:<key>`, and eagerly loaded model catalog in `chatStore`.

### Proposed Fixes
1. [x] **[Completed in caed438e]** Filter out `MODEL_PLACEHOLDER_*` strings, resolving instead to the parent session's active model label. Implemented as `displayableModel()` in `useSubagentStatus.ts` rather than in `ChatSubagentCard.vue`, so the card, `SubagentModal` and `AgentRunCard` all share one rule (golden rule 1 — the three already share this composable). Also rejects Antigravity's `Model: "inherit"` sentinel, which is the only value observed live in an `invoke_subagent` payload and had the same symptom. Parent model comes from `chatStore.agentActivity` for the two chat surfaces and from `run.model` for the Agents panel.
2. [x] In `markdownFileRef.ts` and `useFileRefPreview.ts`: decode `file://` URIs, strip `file:///`, decode `%20` spaces and preserve Windows drive letters (`C:\...`) so editor pills open cleanly (completed).
3. [x] ~~Ensure `startAgentMessage` immediately clears parked/waiting bar states~~ — **already true**, see U-03. Covered by a regression test instead of a change.
4. [x] In `useAgentConfig.ts` and `chatStore.ts`: order metered models last, guard `defaultAgent`, synthesize provisional Antigravity configs, and trigger `ensureModelsLoaded` on mount and agent watch (completed).

### Verification
- Click a markdown link containing spaces (e.g. `file:///C:/Users/.../Software Dev/...`) -> EditorPanel opens the file cleanly without throwing `File not found`.
- Subagent card displays human-readable model name (or inherits parent agent model label) instead of `MODEL_PLACEHOLDER_M318` — `useSubagentStatus.test.ts` covers enums, `inherit` in any casing, and the full task → spec → parent fallback chain.
- Sending a message while parked immediately hides the parked waiting bar — `chat.waitingBar.test.ts`.
- Reloading UI with an Antigravity model selected preserves the model badge and does not fall back to Fable 5.1.
- `npm run lint && npm run typecheck && npm run test:run` — clean.

### Not verified in a running app
The two renderer findings closed here were verified by unit test only. A live
pass (spawn an Antigravity subagent, send while parked) has not been run —
noted so it is not mistaken for end-to-end confirmation.
