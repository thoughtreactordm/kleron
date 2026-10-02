---
taskId: 01M3VYVGE9ME3M6ZBD9H45JWHK
title: Prose doc/folder as chat context
status: in-review
priority: low
labels:
  - renderer
  - prose
  - chat
  - context-cards
workstream: WS27
workstreamId: WS27-9
dependsOn:
  - 01M3VYTQZVQD95J9J2B5E3S5Q0
effort: medium
order: 1
created: '2026-10-01T14:45:49.126Z'
updated: '2026-10-01T19:40:14.393Z'
---
**Agent:** _tbd_ (effort: medium) · Let agents work on a whole writing project. Spec: [[spec-prose-panel]] (D15).

**Goal:** Right-click a doc or pinned folder in the navigator and choose "Add to chat context" to attach a context card to the focused chat.

### Scope
- Reuse the existing context-card pipeline (`CONTEXT_CARD_MIME`, Pin to Chat, Explorer drag-to-chat). No new card type unless the folder case truly needs one; check how Explorer folder drags attach today.
- Drag a navigator node onto the chat as well as using the context-menu action.
- Keep the existing selection → drag-to-chat / Pin to Chat in the editor working under the `prose` selection provider id.
- Folder attach: respect the existing size and file-count limits; report truncation via a toast instead of failing silently.

### Acceptance
- Attaching a pinned folder adds one context card listing its markdown docs, and the agent can read them.
