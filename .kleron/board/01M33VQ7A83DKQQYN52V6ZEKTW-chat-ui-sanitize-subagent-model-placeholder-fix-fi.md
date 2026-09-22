---
taskId: 01M33VQ7A83DKQQYN52V6ZEKTW
title: >-
  Chat UI: Sanitize subagent model placeholder, fix file link URL decoding &
  waiting bar cleanup
status: in-progress
priority: high
labels:
  - renderer
  - chat
  - ui
  - editor
order: 18
created: '2026-09-22T06:09:16.609Z'
updated: '2026-09-22T06:39:00.000Z'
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
- [ ] **U-03 (Medium):** `ChatWaitingBar` remains visible with "Waiting on N subagents" even after a user sends a prompt while parked, because `convWaitingTasks` / `convRunningTasks` does not eagerly reconcile with the new turn in `chatStore`.
- [x] **U-04 (High) [Completed in dd001184]:** Fable 5.1 badge appearing after dev reload due to un-metered fallback and dynamic model catalog race. Ordered metered models last in `PHASE1_AGENTS`, filtered for non-metered agents in `defaultAgent`, synthesized provisional `AgentConfig` for `antigravity:<key>`, and eagerly loaded model catalog in `chatStore`.

### Proposed Fixes
1. [ ] In `ChatSubagentCard.vue` / `subagents` mapping: filter out `MODEL_PLACEHOLDER_*` strings, resolving instead to the parent session's active model label.
2. [x] In `markdownFileRef.ts` and `useFileRefPreview.ts`: decode `file://` URIs, strip `file:///`, decode `%20` spaces and preserve Windows drive letters (`C:\...`) so editor pills open cleanly (completed).
3. [ ] In `Chat.vue` / `chatStore.ts`: ensure `startAgentMessage` or `streamSessionKickoff` immediately clears parked/waiting bar states for the active conversation when the user sends a new message.
4. [x] In `useAgentConfig.ts` and `chatStore.ts`: order metered models last, guard `defaultAgent`, synthesize provisional Antigravity configs, and trigger `ensureModelsLoaded` on mount and agent watch (completed).

### Verification
- Click a markdown link containing spaces (e.g. `file:///C:/Users/.../Software Dev/...`) -> EditorPanel opens the file cleanly without throwing `File not found`.
- Subagent card displays human-readable model name (or inherits parent agent model label) instead of `MODEL_PLACEHOLDER_M318`.
- Sending a message while parked immediately hides the parked waiting bar.
- Reloading UI with an Antigravity model selected preserves the model badge and does not fall back to Fable 5.1.
- `npm run lint && npm run typecheck && npm run test:run`
