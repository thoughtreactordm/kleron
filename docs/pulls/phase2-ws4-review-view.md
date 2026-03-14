# Phase 2 WS4 — Review Mode + Diff Tabs (P2-8)

**Branch:** `phase2/ws4-review-store` → `main`

## Summary

Adds the Review view with side-by-side Monaco diff tabs. REVIEW appears as the 4th nav item in TopMenu; `/review` renders a tab strip for open diff tabs and a read-only MonacoDiffEditor. Unblocks WS-5 (Agent → Review Bridge).

## Changes

### 1. useReviewStore

- `src/renderer/stores/reviewStore.ts` — Pinia store: `tabs`, `activeTabId`, `openDiff()`, `closeTab()`, `setActive()`, `hasDiff()`, `unreviewedCount`, `markAllReviewed()`
- `src/renderer/types/review.ts` — `ReviewTab` interface: `id`, `filepath`, `title`, `language`, `originalContent`, `modifiedContent`, `isReviewed`

### 2. ReviewView.vue + ReviewTab.vue

- `src/renderer/views/ReviewView.vue` — Tab strip (mirrors CodeView pattern), empty state, slot-per-tab layout
- `src/renderer/components/review/ReviewTab.vue` — `VueMonacoDiffEditor` side-by-side, read-only, `minimap: false`
- Empty state: _"No changes to review. Run an agent to see diffs here."_

### 3. TopMenu + routing

- REVIEW nav tab after CODE; badge overlay when `unreviewedCount > 0` (wired for WS-5)
- `/review` route in `router.ts`
- TopMenu: REVIEW icon `i-lucide-view`

### 4. useFileOpen routing

- `.md` → Spec view
- File with pending diff (`hasDiff(filepath)`) → Review view, activate that tab
- Otherwise → Code view

## Commits

1. **feat(ws4): add useReviewStore, ReviewView, and diff routing via useFileOpen**
2. **fix(ws4): use VueMonacoDiffEditor from @guolao/vue-monaco-editor in ReviewView**
3. **feat(review): add ReviewTab component, refactor ReviewView per P2-8 spec**
4. **refactor(TopMenu): improve action handler formatting and update REVIEW tab icon**

## What's not included

- WS-5 Agent → Review Bridge (populate diffs on `terminal:exit`, timeline `review:ready`, badge logic)
- Diffs are not yet auto-populated — call `useReviewStore().openDiff({ filepath, title, language, originalContent, modifiedContent })` manually or via WS-5

## Test Plan

- [ ] `npm run dev` starts without errors
- [ ] REVIEW nav tab visible in TopBar after CODE
- [ ] Navigating to `/review` renders ReviewView
- [ ] Empty state shown when no diff tabs open
- [ ] Tab strip: active tab highlighted, × closes tab
- [ ] `openDiff()` populates tab; MonacoDiffEditor renders original vs modified side-by-side
- [ ] `hasDiff(filepath)` + file click in Explorer → Review view, correct tab activated
- [ ] REVIEW tab badge prop slot ready (shows count when WS-5 wires `unreviewedCount`)
