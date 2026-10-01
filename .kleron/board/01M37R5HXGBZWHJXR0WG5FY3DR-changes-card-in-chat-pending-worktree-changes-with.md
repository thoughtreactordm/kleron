---
taskId: 01M37R5HXGBZWHJXR0WG5FY3DR
title: >-
  Changes card in chat: pending worktree changes with Apply / Discard / Keep,
  gate on leaving the chat
status: in-review
priority: high
labels:
  - experience-modes
  - chat
  - worktrees
  - ui
workstream: WS24
workstreamId: WS24-13
dependsOn:
  - 01M37R4QW4ZW1B8BDV95WE2Z6B
effort: high
order: 3
created: '2026-09-23T18:24:09.646Z'
updated: '2026-09-29T19:11:33.839Z'
---
**Goal:** Make landing an agent's changes a first-class chat flow, and the **primary** path in Lite, where the Agents, Git and Editor panels are hidden. Applies in every mode. Spec: [[spec-experience-modes]] § 4.9.

Hard-gate decision (user, 2026-09-23): **gate on leaving the chat, not every turn.** The agent keeps iterating in its worktree across turns, and changes accumulate. The user can't clear, close, or switch away from a chat with unapplied changes without an explicit choice.

### Scope
- **Changes card:** a persistent card pinned above the composer (not a scrolling message) while the conversation's bound worktree has changes vs its base.
  - Header: "N files changed · +A −D".
  - Expandable per-file list with an inline diff preview. Reuse `ChatDiffCard.vue`'s rendering (Shiki) rather than a new diff renderer. It must work **without the Editor panel** (Lite); "Open in editor" appears only when the Editor panel is available (WS24-2 `isPanelAvailable`).
  - Actions:
    - **Apply** → `worktreeApplyToIndex` (WS24-11). On success: a toast "Changes staged — review and commit", and the card clears. On conflict: list the conflicting files and offer "Keep in worktree" / "Discard". Never partially apply.
    - **Discard** → `worktreeDiscardChanges`, with a confirm step.
  - The existing end-of-turn `ChatDiffCard` summaries stay as history. The Changes card is the single action surface.
- **Leave-chat gate:** clear chat, close the chat panel, switch the chat-zone occupant (including sidebar selection and the WS24-3 single-chat replace), and quit the app with pending changes → a `UModal`: **Apply / Discard / Keep for later**.
  - Keep for later leaves the worktree bound, and the card reappears when the chat is reopened.
  - Hook this into the existing Clear flow without regressing [[clear-chat-fake-resume]]: Clear detaches to a fresh conv, and the worktree stays with the old conversation.
- **Pending-changes indicator:** a badge on conversations in the sidebar that have kept-for-later worktrees.
- **Agent steer** (with WS24-4): when a chat runs isolated, tell the agent its changes live in an isolated worktree and the user will Apply them, so it doesn't claim they're already in the project.
- Read per-conversation state via the `*For(convId)` accessors ([[chat-store-focused-projections-trap]]). Nuxt UI only, no scoped CSS ([[nuxt-ui-no-scoped-css]]).

### Verify
- In Lite: the agent edits files over 2 turns → the card accumulates → Apply → staged and the card clears. Try to switch chats with pending changes → modal. Keep for later → the sidebar badge shows, and reopening restores the card.
- Discard with confirm. Conflict path (edit the same file in the checkout first) → file list, checkout untouched.
- Verify in the live app with screenshots. `npm run lint && npm run typecheck` green.

### Lifecycle / sign-off
Push → in-review. Needs human GUI verification.
