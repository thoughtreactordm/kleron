---
taskId: 01KYTGAK7HZZMFP61C1HQPHJQ7
title: The Agent Mode toggle + dual layout persistence
status: in-review
priority: medium
labels:
  - renderer
  - layout
  - settings
  - ux
workstream: WS17
workstreamId: WS17-4
dependsOn:
  - 01KYTGA2TY79AWJDFBZ9C9K34J
effort: medium
order: 2
created: '2026-07-30T21:54:11.313Z'
updated: '2026-09-02T22:56:59.723Z'
---
**Agent:** _tbd_ (effort: high) · expose Editor Mode and make layout switching transactional and lossless.

**Authority:** [[spec-agent-mode]].

**Goal:** One control flips between Chat Mode and Editor Mode. Each mode restores its own Dockview workspace exactly as left, while all conversation runtimes continue through the flip.

### Locked decisions
- Mode and preset are orthogonal.
- Snapshots are scoped **by mode only**. Layouts are globally scoped today (`layout.ts:35`) and stay that way here.
- **Per-project layouts are out of scope** — that is WS16-7's, and this card must not block on it. What this card owes WS16-7 is a single storage module taking mode as a parameter, so a project key can be added in one place later.
- `layout.defaultMode` is the surfaced global first-open preference.
- First Editor Mode entry seeds one derived topology (spec §3); first Chat Mode entry seeds the active Chat preset.
- A failed outgoing save cancels the flip.
- Popped-out panels dock back before the outgoing snapshot; external bounds need not survive a mode flip.

### Scope
- Add the top-header mode toggle next to the preset selector, a command palette action, and a conflict-audited keyboard shortcut.
- Introduce **one storage module** owning every layout read/write, keyed `layout-state-v3:chat|editor` plus the stored current mode. No caller touches `localStorage` for layout state directly — this is the seam WS16-7 extends.
- Make active built-in/custom preset state mode-aware. The existing global `layout.activePreset` (`layout.ts:37`) becomes the Chat Mode seed during migration, not the active state for both modes.
- Implement the flip transaction: reject/defer during a drag; dock back pop-outs; save outgoing synchronously; clear/restore or seed incoming; apply capabilities/constraints; restore focus.
- Entering Editor Mode removes the protected-zone policy and accepts zero chat panels. Leaving restores the saved Chat Mode zone and its sidebar state.
- Implement one-way idempotent v1/v2 migration from `layout-state-v2`/v1: hydrate conversations, restore legacy JSON, replace bare `'chat'` live inside its group with `chat:<conversationId>`, validate, save v3 Chat Mode, then remove legacy keys. Preserve legacy payload on failure and fall back visibly.
- Migrate legacy custom presets through the same live replacement on first apply, into Chat Mode scope.
- Add `layout.defaultMode` to the settings schema/defaults/types/metadata, Layout settings UI, and settings search. Update copy that says Chat is always visible.

### Verify
- Arrange both modes differently; flip repeatedly → each returns exactly as left.
- Reload in each mode → correct mode and layout restored.
- Flip with two chats streaming and one permission pending → work continues and state is intact after restore.
- Flip with no Editor Mode chats → valid workspace, no empty-group error.
- Flip with a popped-out chat/non-chat panel → outgoing layout retains the panel after normalization.
- Migrate representative v1/v2 layouts and custom presets, including edge groups and a corrupt/retired panel case.
- Grep confirms no layout-state `localStorage` access outside the storage module.
- Toggle/palette/shortcut/settings/search all work.
- Migration/layout/store tests plus `npm run lint && npm run typecheck`.

### Lifecycle / sign-off
Depends on WS17-3. WS16-7 (project-switch teardown) is a **follow-on**, not a blocker. Coordinate with WS16-3/11 for shared palette and shortcut plumbing. Note: saved presets already drop edge groups at HEAD (WS9-1, backlog) — mode snapshots inherit that bug rather than causing it; do not fix it here. Verify in the GUI from the main checkout ([[runs-app-from-main-checkout]]). Branch `ws17/agent-mode-toggle`. Push → in-review.
