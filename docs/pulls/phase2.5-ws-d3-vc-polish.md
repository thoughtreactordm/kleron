# WS-D-3: VC Screen UX Polish

**Branch:** `phase2.5/ws-d3-vc-polish`
**Card:** https://www.notion.so/323735a359b281f6ad2aff197e7d1325
**Phase:** Phase 2.5 — QoL and Polish Pass #1

## Summary

Polishes the Version Control screen and Review view with searchable branch selects, a dynamic Commit→Push button, auto-navigation after the last review approval, and diff editor theme sync.

- **Merge/Rebase branch selects** — Replaced the plain `<UInput>` fields for merge and rebase targets with searchable `USelectMenu` components populated from `gitBranches()` (local + remote combined) on project change. Placeholder reads "Select branch…"; the Go button stays disabled until a branch is selected.
- **Dynamic Commit → Push button** — Replaced the separate static Commit and Push buttons with a single contextual `UButton`. Shows "Commit" when staged files exist and no unpushed commits; shows "Push (N)" when unpushed commits exist; is disabled when neither condition holds. `unpushedCount` is fetched on project change and after every `refreshAll()` call, so the button transitions from "Commit" to "Push (N)" automatically after a successful commit without a page reload.
- **Auto-jump to VC on last review approval** — After "Approve & Stage" stages the final open diff tab and `reviewStore.tabs.length` drops to zero, the router navigates automatically to `/version-control`, closing the review → commit loop without requiring manual navigation.
- **ReviewTab theme sync** — Replaced the hard-coded `theme="vs-dark"` prop on `VueMonacoDiffEditor` with a reactive binding to `useEditorSettings().theme`, so the diff editor always matches the user's chosen Monaco theme.

## Files Changed

- `src/renderer/src/views/VersionControl.vue` — Added `loadBranches()` and `loadUnpushedCount()` helpers; added `primaryLabel`, `primaryDisabled`, `primaryLoading` computeds and `primaryAction()` handler; replaced merge/rebase `UInput` with `USelectMenu`; replaced Commit+Push buttons with single dynamic primary button; removed Push from secondary row (Pull and Fetch remain)
- `src/renderer/src/components/review/ReviewTab.vue` — Added `useRouter` and `useEditorSettings` imports; replaced hard-coded `theme="vs-dark"` with reactive `:theme="editorTheme"`; added auto-navigation to `/version-control` when last tab is closed after approval

## Test Plan

- [ ] Open a project in a git repo with other local or remote branches — the Merge and Rebase fields show a searchable dropdown (not a text input); placeholder reads "Select branch…"
- [ ] Type in the merge/rebase select — list filters to matching branch names
- [ ] Select a branch in the merge field and click Go — merge executes; field reverts to unselected after operation
- [ ] Verify the Go button is disabled when no branch is selected in merge/rebase fields
- [ ] With staged files and no unpushed commits — primary button reads "Commit" and is enabled (requires a non-empty commit message)
- [ ] With no staged files and no unpushed commits — primary button is disabled
- [ ] Commit successfully — button transitions to "Push (N)" without a page reload; N reflects the correct ahead count
- [ ] Click Push (N) — push executes; button returns to disabled or "Commit" state depending on remaining staged files
- [ ] In the Review view, approve diff tabs one by one — after approving the last tab, the app automatically navigates to the Version Control screen
- [ ] Change the Monaco theme in Settings (e.g. switch from vs-dark to vs-light) — open a diff in the Review view; the diff editor reflects the updated theme
