# WS-D-2: BottomBar + Branch Management UI

**Branch:** `phase2.5/ws-d2-branch-ui`
**Card:** https://www.notion.so/323735a359b281978aa0d744a0fe56d7
**Phase:** Phase 2.5 — QoL and Polish Pass #1

## Summary

Polishes the BottomBar branch display and adds branch creation and checkout controls, building on the IPC channels landed in WS-D-1.

- **Branch name constraint** — The branch name display is now wrapped in a `max-w-[200px] truncate` span so long branch names get an ellipsis rather than dominating the bar. The icon, name, and dirty indicator are grouped into a single hoverable button (rounded bg highlight on hover, pointer cursor) that navigates to Version Control.
- **Create Branch button** — A `git-branch-plus` icon button opens a `UModal` with a single text input. Validates that the name is non-empty and contains no spaces, showing an inline error if invalid. On confirm, calls `gitCreateBranch(name, true)` (create and checkout), then refreshes git status so the BottomBar branch display reflects the new branch immediately.
- **Checkout Branch button** — A `git-branch` icon button opens a `UModal` containing a searchable `USelectMenu` populated from `gitBranches()` (local and remote combined, deduplicated). The current branch is pre-selected. Clicking Checkout calls `gitCheckoutBranch(name)` and refreshes git status. Checkout errors surface inline in the modal.
- **Dirty-check guard** — If the working tree is dirty when the user confirms a checkout, the checkout modal closes and a separate warning modal appears (Abort / Continue). Aborting leaves the current branch unchanged; continuing proceeds with the checkout.

## Files Changed

- `src/renderer/src/components/layout/BottomBar.vue` — Full rework of the branch section: constrained width, hover button group, create/checkout UButtons, three UModal dialogs with full interaction logic

## Test Plan

- [ ] Open a project in a git repo — branch name in the BottomBar is visible and truncates with ellipsis when longer than ~200px
- [ ] Hover over the branch name area — background highlights and cursor shows pointer
- [ ] Click the branch name area — navigates to the Version Control screen
- [ ] Click the `git-branch-plus` icon button — Create Branch modal opens with a text input
- [ ] Submit the create modal with an empty name — inline error "Branch name cannot be empty." appears
- [ ] Submit the create modal with a name containing a space — inline error "Branch name cannot contain spaces." appears
- [ ] Submit a valid branch name — branch is created and checked out; BottomBar updates to show the new branch name
- [ ] Click the `git-branch` icon button — Checkout Branch modal opens with a searchable branch list
- [ ] Verify the current branch is pre-selected in the checkout selector
- [ ] Type in the search input — branch list filters correctly
- [ ] Select a different branch and click Checkout — branch switches; BottomBar updates
- [ ] With uncommitted changes, attempt a checkout — dirty-check warning modal appears before proceeding
- [ ] Click Abort in the dirty-check modal — current branch remains unchanged
- [ ] Click Continue in the dirty-check modal — checkout proceeds and BottomBar updates
- [ ] Trigger a checkout conflict (e.g. conflicting uncommitted file) — error message appears inline in the checkout modal
