---
taskId: 01KYTGA2TY79AWJDFBZ9C9K34J
title: Conversations as first-class panels (multi-instance ChatPanel)
status: in-review
priority: high
labels:
  - renderer
  - chat
  - layout
  - dockview
workstream: WS17
workstreamId: WS17-3
dependsOn:
  - 01KYTG9FVBSPKEGJE3TTNB9VHG
  - 01KYTG2WS0P0D73D0F626SAMMA
effort: high
order: 1
created: '2026-07-30T21:53:54.525Z'
updated: '2026-09-02T22:02:19.205Z'
---
**Agent:** _tbd_ (effort: high) · make a conversation—not a numbered view—the unit of chat UI.

**Authority:** [[spec-agent-mode]].

**Goal:** Every non-welcome `ChatPanel` is canonically identified as `chat:<conversationId>`, owns a composer for that conversation, and can unmount or close without affecting the conversation's turn.

### Locked decisions
- One mounted panel per conversation per layout. **A popped-out conversation counts as that one panel** — the pop-out window *is* the panel, hosted elsewhere.
- Create a durable conversation id before opening a new panel; there are no anonymous `chat-2` drafts.
- The bare runtime `'chat'` id is removed after compatibility migration.
- Every chat panel owns its composer. A detached composer is out.
- Chat Mode keeps one protected chat-zone occupant and its sidebar; Agent Mode has no persistent sidebar.
- Dockview active panel is the focus authority.
- Panel params carry `{ conversationId }` **only**. `instanceId` is not stored — it is `chat:${conversationId}` by construction, and a stored copy can only disagree with the id it came from.

### Scope
- Replace numbered chat-panel creation and the spawned-panel registry (`stores/chat.ts:437-451`) with `chatPanelId(conversationId)` and canonical conversation↔panel lookup. Opening an already-mounted conversation focuses it.
- Remove primary-vs-spawned rendering. Every project chat view receives and validates `conversationId` in its id and params. Keep the project-less welcome chat as a separate embedded case.
- **Param repair, not rejection:** if a restored panel's `conversationId` is missing or disagrees with its parsed id, repair it from the id and log. Do not drop the panel — losing a user's panel is worse than the mismatch. Only an unparseable id or a deleted conversation prunes the view.
- Chat Mode sidebar selection replaces the protected zone occupant in the same group. "Open in new panel" opens/focuses the canonical panel outside the zone.
- Change AgentRunCard, View/Chat, conversation links, and other launchers to focus/open by conversation id rather than switch a global primary panel. **A launcher targeting a popped-out conversation focuses and raises its external window** rather than creating a second docked copy; if that window was closed, it opens a docked panel normally.
- Convert every panel-facing focused projection to an explicit per-conversation API: messages/session, permissions and permission mode, tasks, queue, selected agent/effort/FAFO, stop/retry/plan actions, and command routing. WS16-6 supplies the per-chat selection storage; do not reintroduce globals.
- Move composer draft, pinned context cards, staged attachments/GIF, and prompt-history cursor into conversation-keyed view state so several panels can hold independent unsent work and survive unmount/remount.
- Closing a chat panel closes only the view. Deleting a conversation explicitly closes its mounted view and invalidates stale saved views. Closing a streaming panel must not stop the stream.
- Live-sync tab titles from the conversation title. Preserve id/params through pop-out and dock-back; update PopoutShell and all metadata/component parsing for colon ids.
- Make custom/global chat actions target the active chat panel only. When no chat panel is active, open the conversation launcher instead of silently using the last-focused conversation.

### Verify
- Open three conversations; exactly one canonical panel exists for each.
- Run two turns concurrently; messages, tool cards, diffs, usage, queue, tasks, prompts, agent/effort/FAFO, context cards, and permission prompts remain isolated.
- Hold different unsent drafts/context in two panels, close/reopen and remount each → both restore correctly.
- Rename → tab title updates live.
- Close a streaming panel, reopen → turn and output remain intact.
- Pop out/dock back → id and conversation params remain intact.
- Pop a conversation out, then launch it from the palette/sidebar/AgentRunCard → its window is raised, no duplicate docked panel appears.
- Hand-corrupt a saved panel's `conversationId` param → panel restores repaired, not dropped.
- Delete a conversation → no stale live panel; a stale snapshot prunes it on restore.
- Chat store/layout tests plus `npm run lint && npm run typecheck`.

### Lifecycle / sign-off
Depends on WS17-2 and WS16-6 (`ws16/per-chat-selection`) — WS16-6 is a hard prerequisite: agent/effort/FAFO are module-level refs today (`stores/chat.ts:304-321`), so two chat panels would render each other's selections by construction. Coordinate with WS10 chat state work. Verify in the GUI from the main checkout ([[runs-app-from-main-checkout]]). Branch `ws17/chat-panels`. Push → in-review.
