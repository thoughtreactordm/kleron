---
title: 'Spec: Multi-Project Workspaces'
created: '2026-09-04T14:13:21.006Z'
updated: '2026-09-04T14:13:21.006Z'
---
> VS Code-style multi-folder workspaces. A top-bar **Project Picker** becomes the single owner of context switching (workspace · active repo · branch · worktree), the Explorer grows multi-root, and the Git panel is dialled back to a narrow, toolbar-led, single-repo view — retiring the BottomBar's branch controls.

**Status:** draft — to be materialized as workstream **WS19 Workspaces**.

# Spec: Multi-Project Workspaces

## 1. Premise

Kleron assumes exactly one open folder, and that assumption is load-bearing: `currentProject: ref<Project | null>` in `src/renderer/src/stores/app.ts:8`, a module-level `currentProjectPath` in `src/main/services/projectState.ts:11`, five singleton watchers each started with one path, and 28 of 29 git IPC channels calling an ambient `getGit()` with no path argument. A code editor cannot go to market in 2026 without workspaces, so this is the last foundational thing standing between Kleron and 1.0 RC.

The bet that makes this tractable: **the PM layer does not go multi-root.** One folder in the workspace is the *PM root* and owns `.kleron/` (board, wiki, workstreams, loops, artifacts) and `chat.db`. Kanban, Wiki, Ouro and Chat then need no changes at all, `.kleron/` stays git-tracked inside a real repo per [[kleron-pm-files-tracked]], and the four singleton PM watchers keep working untouched. Only the Explorer, the Git panel and the file watcher genuinely become plural.

The second bet: **git stays pinned to one active repo.** We considered a VS Code-style stacked multi-repo Source Control view and rejected it — it forces the git store into a `Map` keyed by repo and a repo path threaded through all 29 IPC channels, for a view you'd rarely use. Instead `getGit()` re-points to whichever repo the Picker has active, and a separate lightweight per-root status feed exists solely to decorate the Explorer. The expensive refactor buys almost nothing; the cheap one buys everything visible.

## 2. Decisions (locked)

| Dimension | Decision | Rationale |
|---|---|---|
| PM layer ownership | **Primary root owns `.kleron/` + `chat.db`** | Keeps the PM layer git-tracked inside a repo; Kanban/Wiki/Ouro/Chat and their four watchers need zero changes |
| Workspace definition | **Untitled in app state → `Save Workspace As…` writes `.kleron-workspace.json`** | VS Code's model. Adding a second folder never blocks on a file dialog; saved workspaces are portable and committable |
| Git panel scope | **One active repo, pinned to the Picker** | Store stays largely singular and simply re-points; avoids threading a repo path through 29 channels |
| Git panel switcher | **Mini-picker switches branch + worktree only** | Repo switching stays the Picker's job — one control per concern, no duplicated repo list |
| Explorer decoration | **Lightweight `git status` feed for every root** | Every root stays coloured and dimmed; the heavyweight panel stays single-repo |
| Agent cwd | **Per-conversation, pinned at creation, defaults to active repo** | Matches how chats already bind worktrees via `TaskWorktreeService`; a Picker switch must not redirect a running agent |
| Terminal cwd | **Active repo at open, per-tab root picker, pinned once opened** | Same rule as chat; a running shell never moves under you |
| MCP awareness | **`kleron_workspace_info` tool + `--append-system-prompt` steer** | Tool gives capability, prompt gives discoverability — Claude ignores MCP tool descriptions ([[claude-ignores-mcp-tool-descriptions]]) |
| Worktree selection | **Becomes the active repo in place** | Worktrees are transient agent sandboxes; reversible in one click, no persistent workspace mutation |
| Claims | **Every workspace folder is claimed** | Every root now gets a file watcher, so today's "no two instances share watchers/SQLite" guarantee must extend to all of them |
| Terminology | **A workspace contains project folders** | `Project` stays the per-folder record; a bare folder is an implicit single-folder workspace, so `kleron_open_project` and the welcome screen keep working unmigrated |
| Commit graph | **Deleted with the wide view; rebuilt only if an end-of-workstream spike fixes the math** | The graph's layout is wrong today; extracting a wrong graph into its own panel just makes it bigger |

An earlier pass selected a stacked multi-repo Git panel with one commit box per repo group. **Superseded** by the single-active-repo decision above — there is exactly one commit box.

## 3. The workspace model

### Shared types — `src/shared/workspace.ts` (new)

```ts
export interface WorkspaceFolder {
  id: string      // stable ULID — survives the folder being moved on disk
  path: string    // absolute
  name: string    // display name; defaults to basename, user-renamable
}

/** The active repo may be a workspace folder OR a transient worktree of one. */
export type ActiveRepo =
  | { kind: 'folder'; folderId: string }
  | { kind: 'worktree'; folderId: string; path: string; branch: string }

export interface Workspace {
  id: string
  name: string             // 'Untitled Workspace' until saved
  filePath: string | null  // .kleron-workspace.json once saved
  folders: WorkspaceFolder[]
  pmRootId: string         // folder owning .kleron/ + chat.db
  activeRepo: ActiveRepo
}
```

`ActiveRepo` being a union rather than a folder id is the detail that makes "pick a worktree → it becomes the active repo" work without mutating `folders`.

### On-disk form — `.kleron-workspace.json`

Paths are stored relative to the workspace file, VS Code style, so a saved workspace survives being cloned to a different machine:

```json
{
  "version": 1,
  "folders": [{ "path": "." }, { "path": "../shared-lib", "name": "Shared" }],
  "pmRoot": "."
}
```

### Main-process state — replacing the `currentProjectPath` singleton

`src/main/services/projectState.ts` becomes a small workspace registry. The three accessors below replace every current call site of `getCurrentProjectPath()`, and choosing the right one per call site *is* the refactor:

| Accessor | Replaces `getCurrentProjectPath()` for |
|---|---|
| `getPmRoot()` | `.kleron/` consumers — kanban, wiki, workstream, loop, artifacts, `chat.db`, `TaskWorktreeService` |
| `getActiveRepoPath()` | `getGit()` — every git IPC channel keeps working unchanged |
| `getWorkspaceRoots()` | `FileWatcherService`, and the `assertWithinProject` security boundary |

**`assertWithinProject` → `assertWithinWorkspace`.** This is a security boundary, not a convenience: it currently resolves a path against the one project root and throws otherwise, gating every `fs:writeFile` / delete / rename. It must now accept a path under *any* workspace root. Widening it is the single riskiest line in this spec and gets its own review.

### New IPC — `src/main/ipc/projectHandlers.ts`

| Channel | Args | Returns |
|---|---|---|
| `workspace:get` | — | `Workspace \| null` |
| `workspace:addFolder` | `path` | `{ ok: true; folder } \| { ok: false; reason: 'claimed' \| 'duplicate' \| 'nested' }` |
| `workspace:removeFolder` | `folderId` | `{ ok: boolean; reason?: 'pm-root' }` |
| `workspace:setActiveRepo` | `ActiveRepo` | `void` — re-points `getGit()`, broadcasts change |
| `workspace:setPmRoot` | `folderId` | `{ ok: boolean }` — closes chat.db, restarts PM watchers |
| `workspace:saveAs` | `filePath` | `{ ok: boolean }` |
| `workspace:open` | `filePath` | `{ ok: boolean; unavailable: string[] }` |

`project:setPath` survives verbatim as the single-folder entry point — it now constructs an implicit one-folder workspace. `project:getStartupProject`, `project:isClaimed`, `project:getClaimedByOthers` and `dialog:openFolder` are unchanged.

### Claims

`ProjectClaimRegistry` already keys claims by path with a PID and a mkdir lock, so it needs no structural change — the workspace simply claims N paths instead of one. What *is* new is partial failure: **opening a workspace whose second folder is claimed by another window must open the workspace with that folder marked unavailable, not refuse the whole thing.** An unavailable folder renders in the Explorer as a disabled root with the existing "open in another Kleron window" hint, and `workspace:open` returns the `unavailable` list so the UI can say so once.

## 4. Project Picker

Lives in the top bar between the File/View/Go menus and the layout preset selector, replacing nothing there.

**Trigger** — workspace name, a vertical divider, then the active repo's branch:

```
[◧] my-workspace │ ⑂ ws19/picker ● ▾
```

The dirty dot and branch come from the active repo. With a single-folder workspace the name is the folder name, exactly as the BottomBar reads today. Detached HEAD shows the short SHA; a non-git folder shows the folder name with no divider.

**Dropdown sections**, in order:

| Section | Contents |
|---|---|
| Folders | One row per workspace folder — name, branch, dirty dot. Selecting sets the active repo. Row context menu: Remove from Workspace, Rename, Set as PM Root |
| Branches | Local branches of the active repo, filterable. Select to checkout; `Create branch…` inline |
| Worktrees | Named worktrees plus agent-created ones (`wt/<ts>-<hash>`, labelled with their bound card where `TaskWorktreeService` knows one). Select → becomes active repo. `Create named worktree…` inline |
| — | `Add Folder to Workspace…` |
| Recent | Recent workspaces and projects, from the existing `recentProjects` store key plus a new `recentWorkspaces` |

`Save Workspace As…` and `Open Workspace…` live in the **File menu**, not the dropdown — the Picker navigates, the File menu configures.

Checking out a branch with a dirty tree keeps today's confirm step; the three modals currently defined inline in `BottomBar.vue` (create / checkout / dirty-check) move into the Picker or become shared dialogs.

## 5. Explorer — multi-root

`FileExplorer.vue` currently reads one root (`store.currentProject.path`), derives its header from `getProjectFolderName()`, and `provide()`s a single global `expandedPaths` Set to the whole tree.

- **Header** shows the **workspace name**. With one folder it shows the folder name — visually identical to today.
- **Root sections**: with ≥2 folders each root renders as a collapsible section header (name, git branch, unavailable badge). With exactly one folder there is no section wrapper — the tree renders flat, as now.
- **Per-root state**: `expandedPaths` becomes keyed by root id, as do `rootNodes` and the `refreshDir` invalidation signal. `activeFilePath` stays global — one file is active across the workspace.
- **Add folder** affordance in the header, alongside the existing `InsightsPopover` button.
- **Drag/drop and context menus** are unchanged; `ContextCard` already carries an absolute path, so nothing downstream cares which root a file came from.

### Ignored-file de-emphasis

The current rule is `opacity-45` when `gitStore.getFileStatus()` returns `'ignored'`. **It has never fired** — see §9. Once the underlying bug is fixed:

- Ignored entries render dimmed **and italic**, so they read as inert rather than merely faint.
- A directory that is *wholly* ignored is dimmed at the folder row, not just its contents — `node_modules` stops looking active before you expand it. `git status --ignored` in its default traditional mode reports exactly this, collapsing a fully-ignored directory to one `!! node_modules/` entry, so the data arrives in precisely the shape the UI wants.
- New setting **`explorer.hideIgnoredFiles`** (default `false`) filters them out of the tree entirely, with a toggle in the Explorer header and an entry in the Explorer settings tab.

Watcher-excluded-but-not-gitignored paths are deliberately **not** dimmed — considered and dropped as a distinction users don't hold.

### Git decoration for every root

New channel `git:statusesForRoots(roots: string[])` returns `Record<rootPath, FileStatusEntry[]>`, driven by the existing 5-second `gitPollTimer` in `FileWatcherService` extended per root. The git store gains `statusesByRoot: Map<rootPath, RootStatus>`; `getFileStatus(absolutePath)` loses its `projectRoot` parameter and resolves the owning root itself.

**Ignored lookup must become a prefix test.** `getFileStatus`/`getDirStatus` are exact `Map` key lookups against `toRelative()` output (`src/renderer/src/stores/git.ts:146-152`), which cannot match a file *inside* a collapsed `!! node_modules/` entry. Each `RootStatus` carries a sorted array of ignored directory prefixes alongside the exact map, and ignored resolution is: exact hit, else any prefix match.

## 6. Git panel — narrow, toolbar-led

`VersionControlView.vue` today is an `@container` with a `@md:` breakpoint splitting into two layouts. **The wide branch is deleted**, along with everything that only rendered in it.

**New top-to-bottom layout:**

1. **Header toolbar** — one row, centralising every operation that currently hides in a collapsible:
   - Active repo name (static label — repo switching is the Picker's job)
   - Branch mini-picker: current branch, dropdown to checkout / create branch / switch worktree
   - Icon buttons: Pull · Push · Fetch · Refresh
   - Overflow `⋯`: Stash, Stash Pop, Discard All, Merge…, Rebase…
2. **Commit area** (below)
3. **Staged** / **Changes** lists — `GitChangesList` unchanged
4. **Recent Commits** — `GitRecentCommits` unchanged

**Dies:** the `@md:` wide pane, `GitBranchToolbar.vue` (its Pull/Fetch/Merge/Rebase fold into the toolbar and overflow), the `REMOTE` and `BRANCH` `UCollapsible` sections, `HistoryPane`, `GitGraph.vue`. **Ports untouched:** `GitChangesList.vue`, `GitRecentCommits.vue`, `GitBranchBar.vue`'s ahead/behind badges (absorbed into the toolbar).

### Commit control

Two defects drive this. The **Draft** button sits in the `UTextarea`'s `#trailing` slot (`GitCommitBox.vue`), which is why commit text runs under it. And the primary button emits `primary-action`, which pushes when there are unpushed commits and no staged files — so the dropdown beside it duplicates the button's own behaviour rather than offering anything distinct.

```
┌────────────────────────────────────────┐
│ feat: describe your change             │   ← UTextarea, full width, nothing overlaying
│                                        │
└────────────────────────────────────────┘
[✨ Draft]                    [ Commit ▾|▾]   ← Draft on its own row; UFieldGroup on the right
```

- **Draft** moves out of `#trailing` onto a control row beneath the textarea. The textarea gets its full width back.
- The commit control becomes a **`UFieldGroup`** of two buttons: a **stateful primary** and a **dedicated dropdown trigger**. The dropdown is no longer a passenger on the primary button — clicking the chevron never fires an action.
- **Primary label** stays stateful, as today: `Commit` → `Commit & Push` → `Push (N)` → `Publish Branch` depending on staged files, unpushed count and upstream.
- **Dropdown offers distinct actions**, always available regardless of what the primary currently reads: `Commit`, `Commit & Push`, `Push to remote`, `Publish branch`, `Amend last commit`. `Push to remote` in particular is the thing you have been doing by hand in a terminal.

## 7. Agent, terminal and MCP scoping

**Chat.** Each conversation pins a working directory at creation, defaulting to the active repo at that moment. The composer shows it; it is overridable per conversation. A Picker switch mid-session never redirects a running agent. This aligns with the existing worktree binding path — `TaskWorktreeService` already gives a conversation a directory that isn't the project root.

**Terminals.** New terminals open in the active repo. Each tab carries a small folder indicator that can retarget it before use; once a shell is running its cwd is pinned. New setting `terminal.defaultCwd` (`'activeRepo' | 'pmRoot'`).

**MCP.** Agent PTYs still run in one directory — that is fine and expected. Breadth comes from the MCP layer instead:

- New tool **`kleron_workspace_info`** — returns the folder list with, per folder: absolute path, display name, whether it is the PM root, whether it is the active repo, its git branch, dirty state, and its worktrees.
- A short workspace summary is appended to every agent session via **`--append-system-prompt`**, combined with the existing steers rather than replacing them ([[ws18-5-self-review-loop]]). Kleron's own finding is that Opus ignores MCP tool descriptions and will otherwise assume a single root ([[claude-ignores-mcp-tool-descriptions]]) — the tool alone will not get called.
- Workspace-relative path arguments (`folder:relative/path`) across every path-taking MCP tool were considered and **deferred**; absolute paths from `kleron_workspace_info` are sufficient and the validation surface is large.

## 8. Settings, commands, shortcuts

Per the standing policy, these ship with their features, not in a polish pass.

**Settings** (`src/shared/settings/schema.ts` first, then the matching tab component):

| Key | Default | Tab |
|---|---|---|
| `explorer.hideIgnoredFiles` | `false` | Explorer |
| `workspace.restoreLast` | `true` | General |
| `terminal.defaultCwd` | `'activeRepo'` | Terminal |
| `chat.defaultCwd` | `'activeRepo'` | Chat |

**Command palette:** Open Project Picker · Add Folder to Workspace… · Remove Folder from Workspace… · Save Workspace As… · Open Workspace… · Switch Active Repo… · Create Branch… · Checkout Branch… · Create Named Worktree… · Push to Remote · Toggle Ignored Files.

Create Branch / Checkout Branch are *moves*, not additions — they exist today only as unlabelled icon buttons in the BottomBar with no palette entry.

**Shortcuts** (`src/shared/shortcuts.ts`; the `ctrl_k` chord family is already established):

| Binding | Action |
|---|---|
| `ctrl_k ctrl_w` | Open Project Picker |
| `ctrl_k ctrl_a` | Add Folder to Workspace… |
| `ctrl_k ctrl_i` | Toggle Ignored Files |

## 9. Defects found while specifying

**Ignored files have never been dimmed.** `src/main/ipc/gitHandlers.ts:193` runs `git status --porcelain=v1` with no `--ignored` flag. Git does not emit `!!` entries without it, so the `x === '!' && y === '!'` branch at `:209` is dead code, `status: 'ignored'` is never produced, and the `opacity-45` rule in `FileTreeNode.vue` has never fired since it was written. Fix: add `--ignored`. Its default traditional mode collapses fully-ignored directories to a single entry, which is both cheap and exactly the shape the folder-dimming rule wants.

**The Commit dropdown duplicates its own button.** `GitCommitBox.vue`'s primary button emits `primary-action`, which resolves to push when unpushed commits exist and nothing is staged — the same thing the dropdown's `Push` entry does. Fixed by §6's `UFieldGroup` split.

**Draft overlays the commit message.** It occupies the `UTextarea` `#trailing` slot. Fixed by §6.

## 10. Risks

- **`assertWithinProject` widening** is a security boundary change: after it, every fs write IPC accepts paths under any workspace root. Needs an explicit test that a path under *no* root still throws.
- **PM root removal** would orphan `chat.db` and the board. `workspace:removeFolder` refuses the PM root; changing it is an explicit `Set as PM Root` action that closes the DB and restarts the PM watchers.
- **Partial claim failure** must degrade to a disabled root, never to a refused workspace — otherwise one stale claim makes a workspace unopenable.
- **The graph spike may fail.** `GitGraph.vue` and `HistoryPane` are deleted in WS19-5 along with the wide view. `gitGraph.ts` and the `git:graphLog` channel stay in the tree until the spike resolves; if it fails they are deleted too and the feature is cut. Recent Commits already covers the narrow-view history, so nothing is left without a home.
- **Scope discipline.** Phase 1 must land entirely single-root. If multi-root plumbing starts leaking into the Picker or Git panel cards, the phase boundary has failed.

## 11. Card breakdown — WS19

### Phase 1 — Picker, Git panel, ignored files (all single-root)

| Card | Title | Depends |
|---|---|---|
| WS19-1 | Fix `git:fileStatuses` ignored reporting (`--ignored`); ignored-prefix matching in git store; dim + italicise ignored files and wholly-ignored folders | — |
| WS19-2 | `explorer.hideIgnoredFiles` setting, schema entry, Explorer header toggle, settings tab wiring | 1 |
| WS19-3 | Project Picker component + top-bar placement; trigger with name/branch divider; dropdown shell with Folders, Branches, Worktrees, Recent sections | — |
| WS19-4 | Retire BottomBar left git block; move create/checkout-branch modals and their palette entries + shortcuts into the Picker | 3 |
| WS19-5 | Git panel narrow-only: delete the `@md:` wide pane, `GitBranchToolbar`, `REMOTE`/`BRANCH` collapsibles, `HistoryPane`, `GitGraph`; build the header toolbar | — |
| WS19-6 | `GitCommitBox` rework: Draft out of `#trailing`, `UFieldGroup` stateful primary + distinct dropdown incl. `Push to remote` and `Amend` | 5 |
| WS19-7 | Git panel branch/worktree mini-picker in the header toolbar | 5, 3 |

### Phase 2 — Multi-root

| Card | Title | Depends |
|---|---|---|
| WS19-8 | Workspace model: `src/shared/workspace.ts`, main registry replacing `currentProjectPath`, `assertWithinWorkspace`, implicit single-folder workspace, `.kleron-workspace.json` read/write + Save As | — |
| WS19-9 | Claims across N folders; partial-availability handling; unavailable-root UI state | 8 |
| WS19-10 | `FileWatcherService` multi-root: per-root watcher map, one shared git poll | 8 |
| WS19-11 | Explorer multi-root: root sections, workspace name in header, per-root expanded state, Add Folder affordance | 8, 10 |
| WS19-12 | `git:statusesForRoots` + `statusesByRoot` store + root-resolving `getFileStatus`; wire Explorer decoration for every root | 10, 1 |
| WS19-13 | Active-repo plumbing: `ActiveRepo` union, `getGit()` re-points, Picker + mini-picker drive it, Git panel follows, worktree-as-active-repo | 8, 3, 7 |
| WS19-14 | Agent + terminal cwd scoping: per-conversation pin, terminal tab root picker, `chat.defaultCwd` / `terminal.defaultCwd` | 13 |
| WS19-15 | MCP workspace awareness: `kleron_workspace_info` + combined `--append-system-prompt` steer | 8 |
| WS19-16 | Picker phase-2 completion: multi-folder rows, Add/Remove folder, Recent Workspaces, File-menu Save/Open Workspace | 8, 3 |

### Phase 3 — Conditional

| Card | Title | Depends |
|---|---|---|
| WS19-17 | **Spike:** can the commit-graph layout be made correct? If yes, extract into a dedicated History panel; if no, delete `gitGraph.ts` + `git:graphLog` and cut the feature | 5 |

### Parallelization

Phase 1 has three independent entry points: `1 → 2`, `3 → 4`, `5 → 6`. WS19-7 joins the 3 and 5 chains. Phase 2's spine is `8 → (9, 10) → (11, 12, 13, 15) → (14, 16)`.

**Caution:** worktree agents cut from `main` ([[worktree-agents-branch-off-main]]), so every Phase 2 card must land on `main` before the next one is cut, or be run in worktrees explicitly based on the preceding card's branch. Per the file-overlap rule: WS19-8/9/10/12/15 all touch `src/main/ipc/` and `src/shared/` — **serialize them**. WS19-2 and WS19-14 both touch `src/shared/settings/schema.ts` and its tab components; serialize those two against each other and against any other card adding a settings key.

## 12. Verification

Per card: `npm run lint && npm run typecheck`, and the change exercised in the running app from the main checkout ([[runs-app-from-main-checkout]]).

**Phase 1 acceptance**

- `node_modules` and other gitignored paths render visibly dimmed and italic; a wholly-ignored folder is dimmed at its own row before expansion. Toggling `explorer.hideIgnoredFiles` removes them from the tree.
- The BottomBar's left side is empty; nothing on its right side (needs-input indicator, `WidgetHost`) regressed.
- Create Branch, Checkout Branch, Push to Remote and Open Project Picker are all reachable from the command palette, and the three shortcuts fire.
- The Git panel renders identically at every panel width — no layout change across the old `@md` threshold.
- Clicking the commit dropdown's chevron never commits or pushes; `Push to remote` works with staged changes present.
- Commit message text is never occluded at any panel width.

**Phase 2 acceptance**

- A two-folder workspace: both trees render with correct git colours; the Picker switches active repo; the Git panel follows.
- Opening a workspace whose second folder is claimed by another window opens with that root disabled and a single explanatory toast — the workspace still opens.
- `fs:writeFile` succeeds under either root and throws for a path under neither.
- Removing the PM root is refused; `Set as PM Root` re-points the board, wiki and chat DB.
- A conversation started against folder B still executes in B after the Picker switches to A.
- Selecting an agent-created worktree makes it the active repo without adding it to `folders`; the workspace file is unchanged.
- An agent asked "what folders are in this workspace" answers correctly without being told the tool exists.

## Related

[[kleron-pm-files-tracked]] · [[claude-ignores-mcp-tool-descriptions]] · [[worktree-agents-branch-off-main]] · [[runs-app-from-main-checkout]] · [[ws18-5-self-review-loop]] · [[multi-panel-design]] · `src/main/services/projectState.ts` · `src/main/services/ProjectClaimRegistry.ts` · `src/main/ipc/gitHandlers.ts` · `src/renderer/src/stores/git.ts` · `src/renderer/src/components/panels/git/VersionControlView.vue` · `src/renderer/src/components/layout/BottomBar.vue`
