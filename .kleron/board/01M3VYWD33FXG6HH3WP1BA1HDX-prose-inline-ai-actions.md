---
taskId: 01M3VYWD33FXG6HH3WP1BA1HDX
title: Prose inline AI actions
status: in-review
priority: medium
labels:
  - renderer
  - prose
  - delegate
  - ai
workstream: WS27
workstreamId: WS27-14
dependsOn:
  - 01M3VYTGXBBEF3QAXKNBVPSPND
effort: high
order: 0
created: '2026-10-01T14:46:18.464Z'
updated: '2026-10-01T20:49:32.005Z'
---
**Agent:** _tbd_ (effort: high) · Rewrite, Expand, Summarize and Continue, routed through the delegator. Spec: [[spec-prose-panel]] (D15, Inline AI actions).

**Goal:** Select text (or place the cursor) → choose an action → a reviewable inline suggestion appears with Accept / Reject.

### Scope
- Entry points: the selection bubble menu (`UEditor` bubble/toolbar) and slash menu items (extend `useEditorMenuItems`).
- Backend: the existing delegate job service (`DelegateJobService` / renderer equivalent of `kleron_delegate`) with smart routing and `taskClass: 'writing'`. Send the selection plus the enclosing section as context; return plain markdown. No new LLM client.
- Suggestion UI: insert/delete decorations over the affected range, with Accept / Reject / Retry. Pending suggestions block autosave from writing the suggestion text.
- Progress: an inline spinner; the job also shows as a row in the AgentsPanel (existing delegate rows).
- Failures go through `notifyError` with Retry. Cancel on Esc.
- Optional custom-instruction input ("Rewrite: …") in the bubble.

### Acceptance
- Rewrite on a paragraph shows a diff-style suggestion. Accept replaces the text; Reject restores it byte-for-byte.
