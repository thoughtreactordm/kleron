# Git Graph — Phase A: Data, Algorithm & Render

**Branch convention:** `git-graph/phase-a-graph-render`
**Depends on:** —
**Followed by:** [Phase B — Toolbar, Filters & Polish](./git-graph-phase-b.md)

## Goal

Replace the flat "Recent Commits" list shown in the wide-aspect (`@md`) right column of the Git panel with an interactive SVG swimlane graph that visualizes branching and merging. Narrow-aspect layout (`< @md`) is unchanged.

Phase A delivers the working graph in isolation — the surrounding right-column structure (Remote / Branch collapsibles) stays as-is. Phase B reshuffles the surroundings, adds filter chips, hover highlight, and settings keys.

## Scope

In scope:
- New IPC `git:graphLog` returning commits with parent hashes.
- Pure `computeLanes()` function that assigns each commit to a lane and emits edge information.
- Three new components: `GitGraph.vue` (SVG renderer), `HistoryRow.vue` (commit row), `HistoryPane.vue` (container + fetch).
- Branch-name-based lane coloring with hash-fallback.
- Branch/tag pills rendered at lane tips.
- Wedge into `VersionControl.vue` at the `@md` breakpoint, replacing the existing Recent Commits block in wide mode only.
- Preserve existing per-commit interactions: external link on hash click, drag-to-chat, "Pin to Chat" context menu.

Out of scope (Phase B):
- Toolbar reshuffle for Remote/Branch sections.
- Scope filter chips (All / Current / Local).
- Hover-to-highlight-lane.
- Settings keys (`git.history.*`).
- Uncommitted-state pseudo-row, stash entries, commit-detail flyout.

## Data layer

### New IPC handler — `src/main/ipc/gitHandlers.ts`

```ts
ipcMain.handle('git:graphLog', async (_e, opts: { maxCount?: number; allBranches?: boolean } = {}) => {
  const maxCount = opts.maxCount ?? 200
  const allBranches = opts.allBranches ?? true
  const args = [
    'log',
    '--topo-order',
    `--max-count=${maxCount}`,
    '--pretty=format:%H%x00%P%x00%D%x00%an%x00%cI%x00%s'
  ]
  if (allBranches) args.push('--all')
  const raw = await getGit().raw(args)
  return parseGraphLog(raw)
})
```

Parser splits each line on `\x00` into the 6 fields; `%P` is space-separated parents (split on space, drop empty); `%D` is the decoration string ("HEAD -> main, origin/main, tag: v1.0") which gets split into a `refs[]` array with each entry normalized to `{ name, type: 'head' | 'branch' | 'remote' | 'tag' }`.

**Why these flags:**
- `--topo-order` prevents lane swaps caused by date-interleaving of parallel histories.
- `--all` shows every ref. Phase B's filter chips will pass `allBranches: false` for "current branch only" and let the renderer further filter for "local only".
- NUL field separator avoids escaping issues when commit subjects contain `|`, `,`, etc.

### Preload binding — `src/preload/index.ts` & `index.d.ts`

```ts
gitGraphLog: (opts?: { maxCount?: number; allBranches?: boolean }) =>
  ipcRenderer.invoke('git:graphLog', opts ?? {}) as Promise<RawGraphCommit[]>
```

### Shared types — `src/shared/gitGraph.ts` (new)

```ts
export type GitRef = {
  name: string                // "main", "origin/main", "v1.0"
  type: 'head' | 'branch' | 'remote' | 'tag'
}

export type RawGraphCommit = {
  hash: string
  parents: string[]
  refs: GitRef[]
  author: string
  date: string                // ISO from %cI
  subject: string
}

export type LaidOutCommit = RawGraphCommit & {
  lane: number                // 0-indexed column where this commit's dot sits
  parentLanes: number[]       // lane each parent will occupy in subsequent rows
  passThroughLanes: number[]  // lanes that have a vertical line passing through this row but aren't this commit's
  color: string               // resolved CSS color for this commit's lane
}
```

## Lane assignment

New file: `src/renderer/src/utils/computeLanes.ts`.

```ts
export function computeLanes(commits: RawGraphCommit[]): LaidOutCommit[]
```

Algorithm (process commits in topo order, newest first):

Maintain `activeLanes: (string | null)[]` — index → hash that lane is "waiting for". `null` = free slot.

For each commit `C` at row `r`:

1. **Find C's lane.**
   - Lowest `i` where `activeLanes[i] === C.hash`. If none, allocate: lowest `null` slot, or push new lane.
   - Record `C.lane = i`.
2. **Free C's lane** (`activeLanes[i] = null`) — it may be reclaimed by a parent.
3. **Place parents** (`C.parents` in order):
   - First parent: occupy `C.lane` (`activeLanes[C.lane] = parents[0]`).
   - Subsequent parents: if an existing lane already waits for this parent hash, leave it. Otherwise allocate the lowest free slot (preferring slots ≥ `C.lane` to keep merge diagonals going right, then falling back to lower slots if none exist on the right). Record into `C.parentLanes`.
4. **Pass-through lanes:** `passThroughLanes = [indexes where activeLanes[i] != null and i != C.lane and i not in C.parentLanes]`. These get vertical lines through this row.
5. **Compact:** trim trailing `null` slots so `activeLanes.length` stays minimal. Do **not** compact interior nulls — that causes visual jumps. Interior nulls get reused on next allocation.

Edge cases:
- **Initial commit** (`C.parents.length === 0`): step 3 is a no-op. The lane terminates.
- **Octopus merge** (3+ parents): step 3 allocates lanes for parents 2..N as normal.
- **Orphan history root**: appears as a lane that never reconnects. Fine.
- **Empty input**: return `[]`.

### Unit tests — `src/renderer/src/utils/computeLanes.spec.ts`

Cover these fixtures (table-driven):

1. **Linear** — A→B→C. Expect all on lane 0, no pass-throughs.
2. **Simple branch+merge** — main (A→B→D), feature off B (B→C→D). D is merge with parents [B, C]. Expect D on lane 0, C on lane 1, lane 1 freed after D.
3. **Three-way fan-out** — A→B with B→C, B→D, B→E (3 children, 1 parent each). Expect lanes 0/1/2 collapse to lane 0 at B.
4. **Octopus merge** — M with parents [P1, P2, P3]. All three lanes route into M.
5. **Disjoint histories** — two roots with no common ancestor. Two parallel lanes, neither merges.
6. **Lane reuse after termination** — feature branch ends (orphan or initial commit reached) and a later commit reuses that lane index.

## Coloring

New file: `src/renderer/src/utils/laneColor.ts`.

```ts
export function laneColor(refs: GitRef[], laneTipHash: string): string
```

Resolution order (first match wins):

1. **`HEAD`** ref present → CSS var `--ui-primary` (theme primary).
2. **`main` or `master`** ref (any type) → CSS var `--ui-success` (green).
3. **`develop` or `dev`** → CSS var `--ui-info` (blue).
4. **`release/*` or `hotfix/*`** branch → CSS var `--ui-warning` (amber).
5. **`feature/*`, `fix/*`, `chore/*`, etc.** or unnamed → deterministic HSL from `hash(laneTipHash)`:
   - Hue: `hashCode % 360`.
   - Saturation: 55% in light mode, 70% in dark mode.
   - Lightness: 50% in light mode, 65% in dark mode.

The lane's color is **resolved once at the tip** (the topmost commit of that lane in the visible window) and stays consistent for the entire lane. When commits below the tip have decorations, those refs do not change the lane color.

Use `useColorMode` to swap between light/dark variants on theme change. Recompute color memo when `commits[]` changes.

## Rendering

### `src/renderer/src/components/git/GitGraph.vue`

Pure presentational. Props:

```ts
defineProps<{
  commits: LaidOutCommit[]
  rowHeight: number   // 24
  laneWidth: number   // 14
  dotRadius: number   // 4
  maxLanes: number    // soft cap, used for SVG width calc — render past it but clip
}>()
```

Renders a single `<svg>` sized `width = maxLanes * laneWidth + 8`, `height = commits.length * rowHeight`. Inside:

- For each commit: `<circle cx={lane * laneWidth + laneWidth/2} cy={row * rowHeight + rowHeight/2} r={dotRadius} fill={color} stroke="var(--ui-bg)" stroke-width="1.5" />`
- For each parent edge (commit at row `r`, parent at row `r+k`): draw `<path>` from commit dot to parent dot. If `lane === parentLane`, straight vertical line. If different, use a smooth diagonal — cubic Bezier with control points offset vertically by `rowHeight / 2` (S-curve enters/exits each dot vertically).
- For each pass-through lane at row `r`: `<line x1=… y1={r*rowHeight} x2=… y2={(r+1)*rowHeight}>` in that lane's color.

Group elements by lane: `<g data-lane="N" stroke={color} fill={color}>…</g>` so Phase B can add hover-lane highlight via a single CSS rule.

Use a `key` of `commit.hash` on each `<g>` for stable Vue patching.

### `src/renderer/src/components/git/HistoryRow.vue`

Props: `commit: LaidOutCommit`, `githubBase: string | null`. Emits nothing — handles its own drag/click.

Layout (24px tall, flex row):

```
[ short-hash ]  [ pill pill ]  [ subject ………………… ]  [ author ]  [ time ]
```

- **Short hash** (mono, 7 chars): `<a>` if `githubBase` available (opens external), draggable, with the existing `handleCommitDrag` payload shape (`type: 'git-diff'`).
- **Pills at lane tips**: rendered here, not in `GitGraph.vue`. A commit displays pills for each ref it carries. Pill style:
  - `HEAD -> X`: filled pill, `bg-primary text-primary-contrast`, label = `X` with a leading caret glyph or arrow.
  - branch (local): filled pill in the lane's color, `text-{contrast}`.
  - branch (remote, e.g. `origin/main`): outline pill in the lane's color, muted.
  - tag: outline pill, `border-warning text-warning`, leading `i-lucide-tag` icon.
- **Subject** truncated with title-attr fallback for full text.
- **Author** name, truncated, hidden below `@lg`.
- **Time** relative (reuse existing `relativeTime`), shown on row hover only (`opacity-0 group-hover:opacity-100`).

Right-click → `UContextMenu` with "Pin to Chat" (reuse `pinCommitToChat`).

### `src/renderer/src/components/git/HistoryPane.vue`

Props: none. Owns:
- IPC fetch (`gitGraphLog({ maxCount: 200, allBranches: true })` for Phase A; the args become reactive in Phase B).
- Calls `computeLanes()` on the result, memoizes by input identity.
- Subscribes to `window.api.onGitChanged()` for live refresh.
- Layout: relative-positioned container; `GitGraph` absolutely positioned on the left with calculated width, `HistoryRow` list to the right of it. Both inside a single vertical scroll container so they scroll in lock-step.

Empty state: when `commits.length === 0`, render "No commits to display" muted text.

Loading state: skeleton rows OR a single subtle spinner — keep simple, the fetch is fast.

## Integration with `VersionControl.vue`

The wide-mode (`@md`) right column currently contains:
1. Remote collapsible
2. Branch collapsible
3. **Recent Commits** ← replace this block with `<HistoryPane />`

Narrow mode is untouched — the existing Recent Commits flat list stays.

Wrap the right column's content like:

```vue
<div class="@md:hidden">
  <!-- existing Remote, Branch, Recent Commits collapsibles -->
</div>
<div class="hidden @md:flex @md:flex-col @md:h-full">
  <!-- Remote + Branch collapsibles stay here for Phase A -->
  <!-- Phase B replaces this block with a toolbar -->
  <UCollapsible>…Remote…</UCollapsible>
  <UCollapsible>…Branch…</UCollapsible>
  <div class="flex-1 min-h-0">
    <HistoryPane />
  </div>
</div>
```

The existing Recent Commits block (line ~399–453 in `VersionControl.vue`) is removed from the wide branch only.

## Visual specs

- Row height: **24px** (matches existing commit row `py-0.5`).
- Lane width: **14px**.
- Dot radius: **4px** (filled), with **1.5px stroke** in `var(--ui-bg)` so dots stay visible when overlapping lines.
- Edges: **1.5px stroke**, no fill.
- Bezier control offset: `rowHeight / 2` vertical, no horizontal offset (clean S-curves).
- SVG `shape-rendering="geometricPrecision"`.

## Files affected

| File | Change |
|------|--------|
| `src/main/ipc/gitHandlers.ts` | Add `git:graphLog` handler + `parseGraphLog` helper |
| `src/preload/index.ts` | Expose `gitGraphLog` |
| `src/preload/index.d.ts` | Type declaration |
| `src/shared/gitGraph.ts` | **New** — `GitRef`, `RawGraphCommit`, `LaidOutCommit` types |
| `src/renderer/src/utils/computeLanes.ts` | **New** — lane assignment + unit tests |
| `src/renderer/src/utils/computeLanes.spec.ts` | **New** — 6 fixture tests |
| `src/renderer/src/utils/laneColor.ts` | **New** — branch-name color resolver |
| `src/renderer/src/components/git/GitGraph.vue` | **New** — SVG renderer |
| `src/renderer/src/components/git/HistoryRow.vue` | **New** — row + pills + interactions |
| `src/renderer/src/components/git/HistoryPane.vue` | **New** — container + fetch |
| `src/renderer/src/views/VersionControl.vue` | Wedge `<HistoryPane>` into `@md` right column, remove old wide-mode Recent Commits |

Approx. 300 LOC new, ~30 LOC edited.

## UAT

- [ ] Open the Git panel; widen until the `@md` break — graph appears in the right column.
- [ ] Narrow below `@md` — graph disappears, flat commit list restored.
- [ ] Visit a repo with at least one merged feature branch — verify a diagonal connects feature lane back into main at the merge commit.
- [ ] Verify `main` (or `master`) commits are rendered in success-green; `HEAD` commit's lane in primary color.
- [ ] Branch tip with `HEAD -> feature/foo` shows a filled primary pill and an outlined remote pill (if `origin/feature/foo` present).
- [ ] Tag commits show an outlined warning-colored pill with the tag icon.
- [ ] Click a short hash → opens GitHub commit URL in external browser (if remote is GitHub).
- [ ] Drag a commit into the chat — context card appears with hash + message.
- [ ] Right-click a commit → "Pin to Chat" pins a context card.
- [ ] Commit something on the CLI while panel is open — graph refreshes within ~1s (existing `git:changed` propagation).
- [ ] Resize panel between 720px and 2000px — no layout breaks; graph SVG resizes laterally without re-flowing rows.
- [ ] Repo with 200+ commits — performance feels fine; no jank on scroll.
- [ ] Test fixtures in `computeLanes.spec.ts` all pass.
- [ ] `npm run lint && npm run typecheck` pass.

## Risks

- **Lane algorithm correctness on real histories.** Mitigation: fixture tests cover common shapes, plus dogfood on this repo before merging. Visual regressions can be diffed against `git log --graph --oneline --all` ASCII output as ground truth.
- **SVG render cost at 200 rows.** Should be a few KB of nodes; if it stutters on lower-end hardware, fall back to chunked rendering. Defer optimization until proven.
- **Color contrast on the hashed-hue fallback.** Use fixed L+S values per theme mode; verify against both light and dark themes.
