---
title: 'Spec: Kanban Sync (Remote View + State Branch) — SUPERSEDED'
created: '2026-09-27T17:20:34.013Z'
updated: '2026-10-14T18:30:00.000Z'
---
# Spec: Kanban Sync (Remote View + State Branch)

> **Superseded 2026-10-14 by [[spec-kanban-upgrades]] (WS30). Not implemented and no cards were cut.** Kleron no longer syncs board state between teammates. The board is developer-local and gitignored, and team coordination happens in external PM tools that a workstream can link to read-only. This doc stays as a record of the alternative that was considered. The WS25 tag it proposed was later used for the Optimization workstream.

Workstream: **WS25 Kanban Sync** (proposed). Status: draft 2026-09-27, cards not cut. This spec covers Tier 0 (a read-only remote view) and Tier 1 (a git state branch). Tier 2 (a relay or Supabase) is out of scope, but the event format is designed so a Tier 2 transport can plug in later.

## 1. Premise

Cards are flat, git-tracked files, `.kleron/board/<ULID>-<slug>.md`. Status, order and timestamps live in frontmatter. On one machine this works. `KanbanService` resolves every path against the open PM root and never against an agent's cwd (`src/main/services/KanbanService.ts:15-36`), so the UI, the MCP tools and worktree agents all share one board.

It breaks across machines and branches:

- **Moves are invisible to others.** A move is an uncommitted edit in the PM root's working tree. It reaches a collaborator only after it's committed (today, periodic `chore: pm` commits), pushed, merged into their branch and pulled.
- **Status follows the checked-out branch.** Checking out an older branch shows older statuses.
- **Concurrent moves conflict.** Two people moving the same card produce a merge conflict in the card file.
- **Claims are local.** `kleron_kanban_assign_to_me` is a soft lock stored in the local `chat.db` (`task_worktrees`), so other machines can't see it.
- **There is no identity.** Cards have no reporter or assignee. The `agent` field is a preference, not ownership.

**Goal:** status, order and assignment reach every collaborator within about a minute, with no server beyond the existing git remote. Agents and MCP tools keep reading card files exactly as they do today.

## 2. Locked decisions (proposed)

| # | Decision | Choice |
|---|---|---|
| D1 | What syncs | **Coordination fields only:** `status`, `order` and `assignee`. Content (title, body, labels, priority, workstream, dependencies) keeps flowing through normal git commits and PR review. |
| D2 | Transport | **An orphan branch `kleron/state` on the existing remote.** No server; it uses the user's existing git credentials. |
| D3 | Storage format | **Append-only JSONL, one file per author per device:** `log/<handle>/<deviceId>.jsonl`. A device only ever writes its own file, so pushes never conflict. A per-device file (not per-author) keeps one person on two machines conflict-free too. |
| D4 | Conflict rule | **Per-field last-writer-wins by hybrid logical clock (HLC)**, with ties broken by author handle. The fold is deterministic, so every machine computes the same state. |
| D5 | Read path | **Frontmatter stays the read path.** The folded state is materialized into card frontmatter. `KanbanService.getCard`/`listCards`, every MCP tool, the renderer store and a plain `grep status:` keep working unchanged. This reverses the earlier lean toward removing status from frontmatter: materializing it costs one reconcile step and changes no readers. |
| D6 | Byte convergence | **`updated` comes from the winning event's timestamp**, not the local clock, when materializing. Every machine then writes identical bytes for the same state, so git sees identical changes on both sides of a merge and the card files merge cleanly. |
| D7 | Local git layout | **Events are written with git plumbing to a private ref, `refs/kleron/state`.** There's no checkout and no shared index, and nothing touches the working tree or the current branch. The remote branch is fetched into `refs/kleron/remote-state`. Private refs keep the branch out of the Git and History panels. |
| D8 | Identity | **The handle is the PM root repo's `git config user.email`**, with a setting to override it. `reporter` is set once at creation and stored in frontmatter; it's content, not state. `assignee` is state. |
| D9 | Opt-in | **Per project, off by default.** With sync off there are no fetches and no refs. `reporter` is still written because it's useful on its own. |
| D10 | Sequencing | **Tier 0 ships first.** It needs no format change, it builds the fetch scheduler that Tier 1 reuses, and it serves repos that never enable the state branch. |
| D11 | Order | **Midpoint ordering.** A card dropped between two neighbours gets the average of their `order` values. When a gap runs out, the column is renumbered (rare). `order` stays a `number`. Today the drop index is stored directly as `order` without renumbering siblings (`src/renderer/src/stores/kanban.ts:303-335`, `src/renderer/src/composables/useKanbanDnd.ts`), so values can collide. |

## 3. Tier 0: remote view

### 3.1 Sync service and fetch scheduler (WS25-3)

- A new main-process `KanbanSyncService` fetches on an interval (`kanban.sync.fetchIntervalSec`, default 60), on window focus (throttled) and on **Sync now**.
- It needs its own `simple-git` instance bound to the **PM root repo**. It must not use `getGit()` (`src/main/git/gitService.ts:27`), because under WS19 that follows the active repo.
- A fetch only fetches: `git fetch <remote> <baseRef>`. It never pulls or merges, and never touches the working tree.
- If the PM root isn't a git repo or has no remote, sync reports `unavailable` and the UI hides.

### 3.2 Remote diff (WS25-4)

- Read the cards at `<remote>/<baseRef>:.kleron/board/` with `git ls-tree` plus `git cat-file --batch`.
- Refactor `parseCardFile` so parsing from a string is separate from reading the disk, then reuse the parser as is.
- For each card, report which of these differ: `status`, `assignee`, content, remote-only (the card exists only on the remote), local-only.
- `kanban.sync.baseRef` sets the base. Empty means the upstream of the PM root's current branch.
- Results are broadcast on a new `kanban:sync-changed` IPC channel: `{ state, lastFetchAt, diffs }`.

### 3.3 Remote view UI (WS25-5)

- **KanbanPanel header:** a `UButton` sync indicator with a `UChip` count ("3 differ from origin/main") and a tooltip showing the last fetch time. Clicking it runs Sync now.
- **Cards:** a small `UBadge` ("remote: In Review") when the remote status differs.
- **`KanbanCardPopover`** gets an **Adopt remote status** action. Per-card actions go through this popover, not a custom menu.
- **Remote-only cards** are counted in the indicator but not rendered in Tier 0.

Tier 0's limit is that it only sees what has been pushed to the base ref. Tier 1 closes that gap.

## 4. Tier 1: state branch

### 4.1 Event model and fold (WS25-6)

```ts
// src/shared/kanbanSync.ts (new, electron-free)
type SyncField = 'status' | 'order' | 'assignee'

interface CardEvent {
  id: string                    // card taskId (ULID)
  f: SyncField
  v: string | number | null     // null clears the field (e.g. unassign)
  t: string                     // HLC, e.g. "0001790529271413-0003"
  by: string                    // author handle
}

type FoldedState = Record<string, Partial<Record<SyncField, { v: CardEvent['v']; t: string; by: string }>>>

function fold(logs: CardEvent[][]): FoldedState
```

- **Last-writer-wins per `(id, f)`:** the larger `t` wins; for equal `t`, the larger `by` wins. Folding any permutation of the logs gives the same result.
- **HLC:** `t = max(wallClock, lastSeenT)`, plus a counter when the two are equal. Every fold advances `lastSeenT`, so a machine with a slow clock still orders its new events after events it has already seen.
- The fold must stay pure and must not import anything electron-bound, so it runs under vitest.

### 4.2 State ref store (WS25-7)

Tree of the `kleron/state` branch:

```
README.md                         # what this branch is; do not edit by hand
log/<handle>/<deviceId>.jsonl     # append-only, one event per line
```

- **deviceId** is a random id stored once in the app's userData.
- **Append:** build the new tree from the **remote tip's tree** with only this device's file replaced. Use a temporary index (`GIT_INDEX_FILE`), `hash-object -w`, `update-index` and `write-tree`. Commit with the remote tip as the only parent (`commit-tree`), so history stays linear. Then run `update-ref refs/kleron/state <new> <old>`, which is a local compare-and-swap.
- **Push:** `git push <remote> refs/kleron/state:refs/heads/kleron/state`, debounced (about 2s). If it's rejected as non-fast-forward: fetch, rebuild on the new tip, retry (at most 3 times), then leave it for the next tick. Rebuilding is always trivial because this device's file is the only one that changed.
- **Fetch:** the refspec `+refs/heads/kleron/state:refs/kleron/remote-state` runs in the same fetch as Tier 0.
- **First enable:** if the remote doesn't have the branch yet, the first push creates it, with the README as the root commit.
- All state writes go through **one queue** in main.
- **Offline:** events live in the local ref until a push succeeds.

### 4.3 Emitting events (WS25-8)

- `KanbanService` write paths emit an event when a coordination field actually changes: `moveCard`, `updateCard` touching `status` or `order`, and assign/unassign. They reuse the existing content-signature check (`KanbanService.ts:218-256`).
- **Only writes that carry intent emit.** Materialization writes (4.4) and external edits picked up by the watcher (pull, checkout, hand edits) never emit, so there is no echo loop.

### 4.4 Materialize and reconcile (WS25-9)

- **Reconcile:** fold the local and remote refs. For every card with state whose frontmatter differs, call `updateCard` with those fields and with `updated` set to the winning event's time (D6). This goes through the existing atomic, signature-checked write, so an unchanged card is never rewritten.
- **Triggers:** after a fetch, after a local append, and after `KanbanWatcher` reports external changes. A checkout or pull can bring back older frontmatter; reconcile restores the synced fields.
- **Cards with no events:** their frontmatter is the baseline, so enabling sync needs no migration.
- **Events for cards that have no local file** (created on a branch that isn't merged yet) are kept in state and applied when the file appears. The indicator counts them.

### 4.5 Identity, reporter and assignee (WS25-1)

- `KanbanCard` (`src/shared/kanban.ts`) gains `reporter?: string` and `assignee?: string`. Both serialize like the other optional fields and are omitted when unset.
- `reporter` is set at creation from the handle, by both the UI and the MCP create tool. Sync never changes it.
- `assignee` shows on the card as a `UAvatar` with initials and is editable in `KanbanCardPopover`.

### 4.6 Cross-machine claims (WS25-10)

- `kleron_kanban_assign_to_me` keeps its local chat binding (`task_worktrees` in `chat.db`) and also writes `assignee = <handle>`.
- Before claiming, it fetches if the remote state is more than 30s old. It refuses if a different handle is the assignee, unless `reassign: true` is passed. That's the same rule it uses today across chat sessions.
- **The assignee persists through In Review.** Reaching review still releases the local chat binding (`afterCardWrite` in `kanbanHandlers.ts`), but the assignee is a record of who did the work, not a lock.
- Leases with expiry are out of scope.

### 4.7 Card history (WS25-11)

- The card popover gets a **History** view listing that card's events from all logs, newest first ("moved to In Review by alice@… 2h ago").
- A sync log view shows recent events across the board.

## 5. Settings, commands and UI surface

All settings are per project. They go in `src/shared/settings/schema.ts` and are wired into the Kanban/PM settings tab.

| Key | Type | Default |
|---|---|---|
| `kanban.sync.remoteView` | boolean | `false` |
| `kanban.sync.stateBranch` | boolean | `false` |
| `kanban.sync.remote` | string | `'origin'` |
| `kanban.sync.baseRef` | string | `''` (upstream of the current branch) |
| `kanban.sync.fetchIntervalSec` | number | `60` (`0` = manual only) |
| `kanban.sync.identity` | string | `''` (use `git config user.email`) |

- **Command palette:** "Kanban: Sync now", "Kanban: Toggle remote view", "Kanban: Open sync log". Sync now also gets a shortcut binding.
- **Git and History panels:** hide `refs/kleron/*` and the remote `kleron/state` branch (WS19-17 added the History panel on `0-24-0-integration`).
- **MCP:** no new tools. The `kleron_kanban_get_board` output gains `sync: { enabled, lastFetchAt, pendingPush }` so an agent can tell whether it's looking at fresh state.

## 6. Card breakdown (proposed WS25)

| Card | Title | Depends | Summary |
|---|---|---|---|
| WS25-1 | Identity, reporter, assignee | — | Resolve the handle; add `reporter` and `assignee` to `KanbanCard`, the serializer, create paths and the popover. |
| WS25-2 | Midpoint ordering | — | Midpoint `order` on drop and multi-drop, plus column renumbering when a gap runs out. |
| WS25-3 | Sync service and fetch scheduler | — | `KanbanSyncService`, a PM-root git instance, interval/focus/manual fetch, `unavailable` state. |
| WS25-4 | Remote diff | 3 | Parse cards from the base ref, compute per-card diffs, `kanban:sync-changed` channel. |
| WS25-5 | Remote view UI | 4 | Header indicator, card badge, Adopt remote status, settings UI, palette entries. |
| WS25-6 | Event model and fold | — | `CardEvent`, HLC, pure `fold()`, vitest coverage. |
| WS25-7 | State ref store | 3, 6 | Plumbing append, private refs, fetch refspec, debounced push with rebuild and retry. |
| WS25-8 | Emit events | 1, 2, 7 | Intent-bearing write paths emit events; materialization and watcher paths don't. |
| WS25-9 | Materialize and reconcile | 7, 8 | Fold into frontmatter with event-time `updated`; triggers; handling for cards with no local file. |
| WS25-10 | Cross-machine claims | 9 | `assign_to_me` writes `assignee`, fetches if stale, refuses on conflict. |
| WS25-11 | Card history and sync log | 9 | History view in the popover and a board-wide sync log. |
| WS25-12 | Hide sync refs | 7 | Exclude `refs/kleron/*` and `kleron/state` from the Git and History panels. |

**Phases:** Phase 0 is WS25-1, 2 and 6 (no user-visible sync). Phase 1 is WS25-3 to 5 (Tier 0). Phase 2 is WS25-7 to 12 (Tier 1).

## 7. Risks

- **CI runs on every push.** Workflows with `on: push` and no branch filter would run on each state push. Document `branches-ignore: [kleron/state]`, keep pushes debounced, and explain this in the branch README.
- **Branch protection.** A rule matching `*` rejects state pushes. Sync shows a clear error and keeps events local.
- **Handles are published.** Emails end up in the state branch. They're already in the commit history, and `kanban.sync.identity` allows a handle that isn't an email.
- **Checkout churn.** After a branch checkout, reconcile rewrites synced fields, which shows up as working-tree diffs. That's correct (status is global) but visible; the diffs land in `chore: pm` commits as they do today.
- **Hand edits get reverted.** For cards that have events, a hand edit to a synced frontmatter field is overwritten on the next reconcile. Moves should go through the UI or MCP tools.
- **Clock skew.** The HLC preserves order for events a machine has seen. Truly concurrent moves resolve by clock, which can favour a machine with a fast clock. That's acceptable for status.
- **Log growth.** About 150 bytes per event. Compaction (snapshot plus truncate) is in the backlog until logs are measurably large.

## 8. Out of scope / backlog

- Tier 2 transports (a Tailscale relay, Supabase Broadcast/Presence) behind the same `CardEvent` format.
- Syncing card bodies or wiki pages; CRDTs.
- Claim leases with expiry; presence.
- Log compaction.
- Rendering remote-only ("ghost") cards.
- Authenticated identity (Tailscale `whois`, GitHub OAuth, signed state commits).

## 9. Verification

**Unit tests (vitest):**

- **Fold:** last-writer-wins per field, tie-break, `null` clears a field, any permutation of the logs folds identically, and the HLC stays monotonic when the wall clock goes backwards.
- **State store,** against a temporary bare remote: two clones append at the same time, both pushes eventually succeed and both fold identically. Also cover one handle on two devices.
- **Materialize:** the same fold on two clones gives byte-identical card files, and merging the two branches produces no conflict.
- **Ordering:** midpoint inserts, and renumbering when a gap is exhausted.

**In the running app:**

- With two clones of a test repo (two Kleron instances, or one instance plus a script that appends events), a move in A appears in B within one fetch interval. Sync now shows it immediately.
- **Claim conflict:** A assigns a card; B's `assign_to_me` is refused and names A.
- **Sync off:** no fetches happen and no refs are created (`git for-each-ref refs/kleron` is empty).

## Related

[[spec-workspaces]] (PM root and active repo split)
