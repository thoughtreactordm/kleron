# Git Graph — Phase B: Toolbar, Filters & Polish

**Branch convention:** `git-graph/phase-b-toolbar-polish`
**Depends on:** [Phase A — Data, Algorithm & Render](./git-graph-phase-a.md)

## Goal

With the graph from Phase A in place, restructure the wide-mode (`@md`) right column around it: collapse Remote/Branch sections into a compact toolbar, add scope filter chips, add a hover-to-highlight lane interaction, and wire up persistent settings.

This phase is about making the graph the *primary* artifact of the right column rather than just one block among many.

## Scope

In scope:
- Replace Remote + Branch `UCollapsible` blocks in `@md` mode with a single compact toolbar row.
- Filter chip row above the graph: `All` / `Current` / `Local`, plus a refresh button.
- Hover any commit row → highlight its lane (all dots, edges, and pass-throughs in that lane's color group) and dim other lanes.
- Three persistent settings keys.
- Branch tip pills get a subtle hover state and a click action: clicking a branch pill checks out that branch (with confirmation if working tree is dirty).

Out of scope (deferred):
- Commit-detail flyout (files changed).
- Uncommitted-state pseudo-row above HEAD.
- Stash entries inline in the graph.
- Pan/zoom or graph-only fullscreen mode.
- Author avatars.

## Toolbar reshuffle (wide mode only)

Wide mode right-column layout becomes:

```
┌───────────────────────────────────────┐
│ [Pull] [Fetch]   Merge ▾   Rebase ▾  │  ← Row 1: action toolbar
├───────────────────────────────────────┤
│ [All] [Current] [Local]            ↻ │  ← Row 2: scope chips + refresh
├───────────────────────────────────────┤
│  graph + commit rows                  │  ← HistoryPane (fills remainder)
│  ●─┐                  abc1234 feat:…  │
│  │ ●                  def5678 fix:…   │
│  ...                                  │
└───────────────────────────────────────┘
```

### Action toolbar — replaces the two `UCollapsible`s

A single horizontal `flex` row, ~32px tall, with:

- `<UButton size="xs" variant="ghost">` for **Pull** and **Fetch** (icon + label, neutral color).
- `<UDropdownMenu>` triggered by **Merge ▾** — content is the existing `USelectMenu` of branches; selecting a branch immediately runs `merge()`. Same handler that exists today, just relocated.
- `<UDropdownMenu>` triggered by **Rebase ▾** — same treatment.
- Inline error text from `errors.pull`, `errors.fetch`, `errors.merge`, `errors.rebase` shown in a small dismissable row below the toolbar when present.

The narrow-mode (`< @md`) layout still uses the existing collapsibles — don't touch it.

### Scope chip row

Three mutually exclusive chips + a refresh icon button:

| Chip | Behavior |
|------|----------|
| **All** | `gitGraphLog({ allBranches: true })` — every ref. Default for new users. |
| **Current** | `gitGraphLog({ allBranches: false })` — current branch's first-parent ancestry only. |
| **Local** | `gitGraphLog({ allBranches: true })`, then renderer-side filter: drop commits whose only refs are `type: 'remote'`. Keeps local branches and their unique commits. |

Selection persists via `settings.git.history.scope` (see Settings section). Chip styling: use `UButton size="xs" variant="soft"` for unselected, `variant="solid" color="primary"` for selected.

The refresh button re-runs the fetch + relayout. Implementation: call `historyPane.refresh()` exposed via `defineExpose`.

## Hover-lane highlight

When the user hovers a `HistoryRow`, highlight every visual element belonging to that commit's lane index:

- In `GitGraph.vue`, every `<g>` group already has `data-lane="N"` from Phase A.
- `HistoryPane.vue` tracks `hoveredLane: number | null` via `onMouseEnter` / `onMouseLeave` on each row.
- When `hoveredLane !== null`, apply CSS:
  ```css
  .git-graph[data-hovered-lane] g:not([data-lane="X"]) { opacity: 0.25; transition: opacity 120ms; }
  .git-graph[data-hovered-lane] g[data-lane="X"] { filter: drop-shadow(0 0 3px currentColor); }
  ```
  Bind `data-hovered-lane` and the CSS-var-driven `X` selector via Vue.
- Hovering the row also highlights the corresponding row in the list with a faint left-border in the lane's color.

Keyboard accessibility: focusing a row via Tab triggers the same highlight (`focus-within` works).

## Branch pill click → checkout

Phase A renders branch/tag pills next to commits. In Phase B:

- Click a **local branch pill** (`type: 'branch'`, no `origin/` prefix) → confirm via `useToast` confirmation modal if the working tree is dirty (`gitStore.unstagedFiles.length || gitStore.stagedFiles.length`), then call `window.api.gitCheckoutBranch(name)`.
- Click a **remote branch pill** (`type: 'remote'`) → confirm, then create a local tracking branch by calling `gitCreateBranch(name.replace(/^[^/]+\//, ''), true)` (assumes `origin/` prefix; if other remote names exist, strip everything up to the first slash).
- Click a **tag pill** → no-op for now (defer "checkout tag" to a future polish). Cursor stays default-pointer.
- `HEAD` pill is not clickable.

Hover state: pill gets a subtle ring (`ring-1 ring-current/40`) and `cursor-pointer`.

## Settings

Three new keys in `src/shared/settings/schema.ts`:

```ts
{
  'git.history.maxCommits': {
    type: 'number',
    default: 200,
    min: 50,
    max: 1000,
    description: 'Maximum commits loaded in the Git panel history graph'
  },
  'git.history.scope': {
    type: 'string',
    default: 'all',
    enum: ['all', 'current', 'local'],
    description: 'Default scope for the Git history graph'
  },
  'git.history.showRemoteRefs': {
    type: 'boolean',
    default: true,
    description: 'Show origin/* branch decorations in the Git history graph'
  }
}
```

`HistoryPane.vue` reads from `useSettingsStore`:
- `maxCommits` is passed into `gitGraphLog({ maxCount })`.
- `scope` is the initial chip selection and gets written back when the user clicks a chip.
- `showRemoteRefs`: when `false`, `HistoryRow.vue` filters out `refs.filter(r => r.type !== 'remote')` before rendering pills (but the lanes themselves still exist).

### Settings UI — `src/renderer/src/views/Settings.vue`

Add a "Git" section (or extend an existing one) with:
- **Max history commits** — `UInput type="number"` (min 50, max 1000, step 50).
- **Default history scope** — `USelectMenu` with the three options.
- **Show remote-tracking refs** — `USwitch`.

Each needs a computed getter/setter wired to the store, plus a one-line description (the CLAUDE.md "Settings & Theming" convention).

## Polish details

- **Empty state** when current branch has no commits in scope: "No commits on this branch. Switch to All to see other branches." with the All chip highlighted as a CTA.
- **Skeleton on refetch**: when the user switches scope, fade existing rows to 40% opacity for ~150ms while the new data loads, then crossfade in. Prevents visual flash.
- **Refs cap per row**: if a commit has more than 3 refs, show the first 2 + a "+N more" pill that opens a tooltip listing all of them. Prevents the row from blowing out horizontally.

## Files affected

| File | Change |
|------|--------|
| `src/renderer/src/views/VersionControl.vue` | Replace `@md` collapsibles with action toolbar; mount filter chip row above `<HistoryPane>` |
| `src/renderer/src/components/git/HistoryPane.vue` | Filter chips, refresh button, settings wiring, hovered-lane state, `defineExpose({ refresh })` |
| `src/renderer/src/components/git/GitGraph.vue` | Add `data-hovered-lane` binding + CSS for dim/highlight |
| `src/renderer/src/components/git/HistoryRow.vue` | Pill click handlers (checkout / create-tracking), hover ring, refs cap, mouseenter/leave for lane highlight |
| `src/shared/settings/schema.ts` | Three new keys |
| `src/renderer/src/views/Settings.vue` | Git section with three controls |

Approx. 200 LOC new, ~80 LOC edited (most of it in `VersionControl.vue`).

## UAT

- [ ] Wide mode: Remote and Branch collapsibles are gone; action toolbar at top with Pull/Fetch buttons and Merge/Rebase dropdowns.
- [ ] Narrow mode (`< @md`) is unchanged.
- [ ] Filter chips switch the graph: `All` shows every branch, `Current` shows only the active branch's history, `Local` hides origin-only commits.
- [ ] Selected chip persists across app restart.
- [ ] `maxCommits` setting change reflects in the graph after refresh.
- [ ] `showRemoteRefs` off → no `origin/*` pills appear, but remote-tracked commits still occupy lanes.
- [ ] Hover a commit row → its lane lights up across the entire graph; other lanes dim to 25%.
- [ ] Tab through commits with the keyboard — same highlight behavior on focus.
- [ ] Click a local branch pill on a clean tree → checkout happens silently and the graph re-renders with new `HEAD`.
- [ ] Click a local branch pill on a dirty tree → confirmation appears; canceling preserves state.
- [ ] Click a remote branch pill (`origin/foo`) → creates local `foo` tracking branch and checks it out.
- [ ] Tag pills are inert (no checkout action).
- [ ] Commit with 4+ refs shows "first 2 + N more" — tooltip lists all.
- [ ] Pull / Fetch / Merge / Rebase from the toolbar still work; errors surface in the inline error area.
- [ ] `npm run lint && npm run typecheck` pass.

## Risks

- **Toolbar density.** Four controls + dropdowns may feel cramped at exactly 720px. Mitigation: at the breakpoint itself, allow Merge/Rebase labels to collapse to icon-only with tooltip — only show full labels at `@lg`.
- **Pill-click checkout** is destructive-adjacent. A wrong click loses uncommitted state if the user dismisses the confirmation modal carelessly. Mitigation: confirmation modal lists the dirty file count and uses a non-default-action button styling.
- **Remote-branch tracking creation** assumes single-remote setups. Multi-remote repos (rare in this user's flow) should still work — the strip-up-to-first-slash rule covers `upstream/main` etc. Add a doc comment noting the assumption.
- **Scope filter for "Current"** uses git's first-parent ancestry, which omits merge bubbles from feature branches. This is intentional (cleaner "what's on this branch" view) but may surprise users used to GitHub's "compare" view. Worth a one-line tooltip on the chip.
