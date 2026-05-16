# GitPanel Redux — Analysis & Proposal

## Current State

### Architecture

The GitPanel is a two-column layout (`VersionControl.vue`, 808 lines):
- **Left column (290px):** Staged/unstaged file lists with stage/unstage buttons
- **Right column:** Commit textarea + primary action button, Pull/Fetch buttons, Merge/Rebase dropdowns with branch selectors, Recent Commits log (20 entries)

State lives locally in the component (not in `gitStore` — the store only tracks branch/dirty/fileStatuses for the file tree). The VersionControl component maintains its own `stagedFiles`, `unstagedFiles`, `commitLog`, `unpushedCount`, and `branches` refs.

### Refresh Mechanism

**What triggers a refresh:**
1. `FileWatcherService` watches `.git/` directory (depth 3) for changes to `HEAD`, `index`, `FETCH_HEAD`, `MERGE_HEAD`, `REBASE_HEAD`, `refs/`
2. 15-second polling fallback (`setInterval`)
3. Both emit `git:changed` → `App.vue` handler → `gitStore.refresh()`

**The bug:** The `git:changed` event triggers `gitStore.refresh()` in `App.vue`, which updates the file tree coloring — but the VersionControl component has **no subscription to `git:changed`**. It only refreshes:
- On mount / project change (watcher with `immediate: true`)
- After its own actions (commit, push, pull, fetch, stage, unstage)

So external changes (editing a file in Monaco, saving from another editor, CLI commits) are **invisible** until the next user-initiated action or the 15s poll — and even then, the poll only fires `git:changed` which goes to the store, not to the VersionControl component.

Additionally, the `.git/index` file only changes on `git add`/`git commit` — working tree modifications don't touch `.git/` at all. The `fs:changed` event fires for file edits but nothing connects it to a git status refresh.

### UI Issues

1. **Empty space:** The right column uses `space-y-4`/`space-y-5` between sections with full-width separators. Remote (Pull/Fetch) and Branch (Merge/Rebase) take significant vertical space even though they're rarely used, pushing Recent Commits below the fold.
2. **Two-column on desktop:** Unlike VS Code's single-column SCM view, the side-by-side split wastes horizontal space when the panel is narrow (common in a docked panel).
3. **Publish branch:** The `gitPush()` IPC handler already sets upstream (`--set-upstream origin <branch>`), so publishing works — but there's no UI indication that "Push" will also publish. No branch name shown in the commit area.
4. **No inline sync indicator:** VS Code shows a sync icon with ahead/behind counts in the status bar. Here, unpushed count only surfaces as the button label text.

---

## Proposal

### 1. Fix Refresh Timeliness

**Problem:** Working tree edits don't trigger git status refresh in the panel.

**Solution — connect `fs:changed` to a throttled git refresh:**

```
fs:changed (file save) → debounce 500ms → git:changed → VersionControl refreshAll()
```

Implementation:
- In `FileWatcherService`, after emitting `fs:changed`, also emit `git:changed` (already debounced at 150ms, but raise to ~500ms for file-edit-triggered refreshes to avoid hammering `git status` during rapid saves)
- In `VersionControl.vue`, subscribe to `window.api.onGitChanged()` and call `refreshAll()` — mirroring what App.vue does for the store

**Alternative (lighter):** Keep the watcher as-is but reduce the poll interval from 15s to 3s. Simpler but less responsive — a file save would take up to 3s to appear.

**Recommended:** Hybrid — subscribe to `git:changed` in VersionControl AND reduce poll to 5s as a safety net. The `git:changed` event should also fire on `fs:changed` (debounced 500ms) since working tree changes affect `git status` output.

### 2. Streamline Layout (VS Code-style Single Column)

**Current:** Two-column (file lists | actions).  
**Proposed:** Single scrollable column, dense, collapsible sections.

```
┌─────────────────────────────────┐
│ ⌄ Source Control              ↻ │  ← branch name + sync button + refresh
├─────────────────────────────────┤
│ [commit message input........]  │
│ [Commit ▾]  ← dropdown: Commit, Commit & Push, Commit & Sync
├─────────────────────────────────┤
│ ▸ Staged Changes (3)        ⊖  │  ← collapsible, unstage-all button
│   M  src/main/foo.ts        −  │
│   A  src/new-file.ts        −  │
│   M  src/bar.ts             −  │
├─────────────────────────────────┤
│ ▸ Changes (5)               ⊕  │  ← collapsible, stage-all button
│   M  src/baz.ts             +  │
│   ?  docs/readme.md         +  │
│   ...                          │
├─────────────────────────────────┤
│ ▸ Remotes                      │  ← collapsed by default
│   Pull | Fetch | Push          │
├─────────────────────────────────┤
│ ▸ Branches                     │  ← collapsed by default
│   Merge / Rebase controls      │
├─────────────────────────────────┤
│ ▸ Recent Commits (20)          │  ← collapsible
│   abc1234  feat: ...   2h ago  │
│   ...                          │
└─────────────────────────────────┘
```

Key differences from current:
- **Single column** — no wasted horizontal split
- **Commit input at top** — most common action gets prime real estate
- **Commit button with dropdown** — "Commit", "Commit & Push", "Commit & Sync" (like VS Code). Solves the "push freshly committed branch" flow in one click.
- **File lists below commit** — denser row height (py-0.5 → py-px), show status letter (M/A/D/?) with color instead of just filename
- **Collapsible sections** — Remotes and Branches collapse by default, freeing space for file lists and commits
- **Branch + sync in header** — current branch name, ahead/behind badge, one-click sync

### 3. Commit Button Dropdown (Publish/Push Flow)

The primary action button should be a split button with a dropdown:

| State | Primary label | Dropdown options |
|-------|--------------|-----------------|
| Staged files, has remote | Commit | Commit & Push, Commit & Sync |
| Staged files, no upstream | Commit | Commit & Publish Branch |
| Unpushed commits | Push (N) | Sync (pull + push) |
| No upstream, unpushed | Publish Branch | — |
| Clean | — (disabled) | — |

This covers the "freshly committed branch → push to remote" flow without requiring the user to first commit, then separately push. "Publish Branch" specifically calls `git push --set-upstream origin <branch>` (already implemented in the IPC handler).

### 4. Header Bar

Add a compact header row:
- Branch name (clickable → branch picker/checkout)
- Ahead/behind indicators: `↑2 ↓1`
- Refresh button (manual, for when you want immediate sync)
- Overflow menu: Stash, Stash Pop, Discard All

### 5. File Status Display

Current: filename only, + or − button on hover.  
Proposed: status letter + filename + directory path (dimmed), always-visible +/− icon.

```
M  foo.ts  src/main/services/   [+]
```

This matches VS Code's density and provides at-a-glance status.

---

## Implementation Phases

### Phase A — Fix Refresh (small, high-impact)
1. Subscribe VersionControl to `window.api.onGitChanged()` → `refreshAll()`
2. In FileWatcherService, emit `git:changed` after `fs:changed` with 500ms debounce
3. Reduce poll fallback from 15s → 5s

### Phase B — Single Column Layout
1. Remove the two-column split
2. Move commit input to top
3. Convert sections to collapsible `<details>`/disclosure pattern
4. Dense file rows with status indicators

### Phase C — Smart Commit Button
1. Replace single button with split-button dropdown
2. Add "Commit & Push" and "Publish Branch" actions
3. Detect upstream tracking state via new IPC: `gitHasUpstream()`

### Phase D — Header & Polish
1. Branch name + ahead/behind in panel header
2. Branch picker (checkout/create)
3. Stash/discard in overflow menu

---

## Files Affected

| File | Change |
|------|--------|
| `src/renderer/src/views/VersionControl.vue` | Layout rewrite, event subscription |
| `src/main/services/FileWatcherService.ts` | Emit git:changed on fs:changed |
| `src/main/ipc/gitHandlers.ts` | Add `git:hasUpstream` IPC |
| `src/preload/index.ts` | Expose `gitHasUpstream` |
| `src/preload/index.d.ts` | Type declaration |
| `src/renderer/src/stores/git.ts` | Possibly move panel state here for shared access |

## Risk & Tradeoffs

- **Performance:** Running `git status` on every file save could be expensive in large repos. The 500ms debounce + `--porcelain=v1` (already used) keeps it fast. Could add an adaptive backoff if the repo has >10k files.
- **Scope creep:** Merge/rebase UI is rarely used — could defer to Phase D or remove entirely (users who rebase tend to prefer CLI). Keeping it collapsed by default is a compromise.
- **Store consolidation:** Moving VersionControl's local state into `gitStore` would let other panels (e.g., ChatPanel showing "you have unpushed commits") access git state. Worth doing but adds coupling — recommend Phase B.
