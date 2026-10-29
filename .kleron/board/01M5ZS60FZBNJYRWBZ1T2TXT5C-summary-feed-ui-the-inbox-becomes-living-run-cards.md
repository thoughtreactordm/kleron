---
taskId: 01M5ZS60FZBNJYRWBZ1T2TXT5C
title: >-
  Summary feed UI: the Inbox becomes living run cards, explained approvals and
  the digest card
status: in-review
priority: high
labels:
  - familiar
  - ui
  - p2.5
workstream: WS31
workstreamId: WS31-31
dependsOn:
  - 01M5ZS5CVMFMSD2TYDGSYD2CAF
effort: high
order: 176
created: '2026-10-27T22:55:03.164Z'
updated: '2026-10-28T23:15:11.271Z'
---
**Goal:** Replace the Inbox's rows with readable cards. Every action available today still works from the card. Spec: [[spec-familiar-summary]] S4, S5, S7, §4.3, §4.6.

### Scope
- **FamiliarInbox.vue → feed.** Keep the tab name "Inbox" unless review says otherwise. It renders `FamiliarCard`s from the card model:
  - **Run card:** the latest update's headline, body and *next*, plus state badge, cost and agent. "Timeline" opens the run in the Runs tab. Earlier updates sit behind a `UCollapsible`.
  - **Action card** (approval), nested under its run card:
    - the headline, which is the summary
    - **Why** (from `why`; until the report-and-rationale card lands, show "No reason given")
    - **What will happen**: the grant in plain words, e.g. "push `familiar/ws30-8` to `origin`", built from `GrantSpec`
    - Approve / Deny through the existing `useFamiliarActions`
    - **Details** (`UCollapsible`) rendering the payload with `ToolResultJsonTree`, which replaces the `<pre>` and `payloadText`
    - Match `ChatPermissionPrompt.vue`'s layout so approvals look the same in chat and here. That component can't be reused: it decides through the chat store.
  - **Stopped run:** its run card keeps Resume / Discard / Continue in chat.
  - **Catch-up card** and the **digest card** (the brief), pinned at the top until read. It links to the Brief tab, which stays.
- **Order:** pinned digest first, then cards needing action, then running runs, then the rest by `updatedAt`.
- Mark cards read when they are seen (`familiar:cards:markRead`). The panel badge counts unread action cards.
- Nuxt UI only: `UCard`, `UBadge`, `UButton`, `UCollapsible`. No scoped CSS and no colored left stripes.

### Verify
- Every action available in today's inbox works from the feed: approve, deny, resume, discard, continue in chat, catch-up and brief.
- Two concurrent runs show as two living cards. An approval appears under the right one.
- `npm run lint && npm run typecheck`. GUI check in your dev instance.

### Lifecycle / sign-off
PR into the P2.5 release's integration branch. Push, then In Review.
