---
taskId: 01M1PD1NN9HD13W3PB98CEYSG2
title: Retire the BottomBar git block; move branch actions into the Picker
status: in-review
priority: medium
labels:
  - picker
  - chrome
  - git
workstream: WS19
workstreamId: WS19-4
dependsOn:
  - 01M1PD1DS68A8TGCG5VEM7G6GT
order: 3
created: '2026-09-04T14:27:00.904Z'
updated: '2026-09-04T16:27:14.180Z'
---
Delete the left side of `src/renderer/src/components/layout/BottomBar.vue` now that the Picker carries the same information better.

## Dies

- The branch button (icon + name + dirty dot) and its `goToVersionControl()` handler.
- The two unlabelled icon buttons: create branch, checkout branch.
- The three inline `UModal`s: create branch, checkout branch, dirty-state confirm.

## Moves

- Create-branch and checkout-branch flows move into the Picker (WS19-3) or become shared dialogs it opens. **Keep the dirty-tree confirm step** — it exists today and must survive.
- Both gain command palette entries (**Create Branch…**, **Checkout Branch…**) — these are *moves*, not additions: they exist today only as unlabelled icon buttons with no palette entry at all.

## Must not regress

The right side of the BottomBar — the needs-input attention indicator and `WidgetHost` — is untouched. The left side simply becomes empty.

## Verify

BottomBar left is empty; right side behaves identically; both branch actions reachable from the Picker and the palette. `npm run lint && npm run typecheck`.

Spec §4, §8 — `.kleron/wiki/spec-workspaces.md`
