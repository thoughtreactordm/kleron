---
title: 'Spec: Kanban Upgrades (Panel Polish + External PM Linking)'
created: '2026-10-14T17:23:05.431Z'
updated: '2026-10-14T18:04:57.192Z'
---
> **2026-11-28: Part B (WS30-7..17) is superseded by [[spec-spec-to-ship]]**, which keeps D1–D4, D7 and D9–D13, tightens D8 (no outward updates at all), and replaces D14 and D15. Part A shipped. The Part B cards get re-cut from that spec.

Status: **design locked, cards cut** (2026-10-14) as workstream **WS30 Kanban Upgrades** (WS30-1..17). Replaces the draft [[spec-kanban-sync]], now marked superseded, which had no cards cut and was never implemented.

**Release targets:** Part A (WS30-1..6) ships as **0.26.x patches**. Part B (WS30-7..17) is the **0.27.0** minor release, gathered on its own integration branch (`0-27-0/integration`) per the Versioning & Branches rules.

## 1. Premise

The Kanban panel is one of the oldest panels and has had little UI/UX work beyond virtualization. This spec has two parts:

- **Part A: Panel polish.** Fixes for long-standing annoyances.
- **Part B: External PM linking.** Earlier attempts tried to sync board state between teammates ([[spec-kanban-sync]]: a git state branch, HLC last-writer-wins). This spec goes the other way. Kleron's kanban is a **developer-local** board of *microtasks*: the steps that add up to a ticket's acceptance criteria, which matter only to the developer and their agents. Coordination between developers lives in established tools (Jira, Linear, GitHub). Kleron cards stop being git-tracked, and a workstream can bind to an external ticket that Kleron **reads but never writes**.

This fits golden rule 3: Kleron is never the source of truth for team state, needs no server, and collaboration stays in the tools teams already trust. Agents that need to write back (move a ticket, comment, link a PR) use the vendor's own MCP server; Kleron does not duplicate that.

## 2. Current state (HEAD, 2026-10-14)

- Cards live in `.kleron/board/<ULID>-<slug>.md` as frontmatter + markdown body (`src/shared/kanban.ts:103-147`). Known keys: `KNOWN_FRONTMATTER_KEYS` (`src/main/services/KanbanService.ts:47-63`). Unknown keys round-trip through `extra`.
- Writes are atomic (tmp + rename) and idempotent (content signature). "Git-tracked" is a design assumption only; no code calls git.
- Workstreams live in `.kleron/workstreams.json` as `{ tag, name, description, color, order, cardCounter, dependsOn }`, and cards get `workstreamId` = `${tag}-${n}`. There is no archive concept.
- Triage: the `triage` status sits off-board and has `triageKind` bug | suggestion | human-verify (`kanban.ts:24`, `214-215`).
- Task ↔ worktree bindings already live in per-project SQLite.
- Secrets: `SecretsService` (safeStorage, Linux password-store fallback) + `SecretInput.vue` exist and are reused.

## 3. Locked decisions

| # | Decision | Choice |
|---|---|---|
| D1 | Card residency | **Gitignored in place.** `.kleron/board/` stays where it is. No code moves, agents can still grep the files, and Obsidian compatibility holds. |
| D2 | What else is local | **Local:** `board/`, `board.json`, `workstreams.json`. **Tracked:** `wiki/`, `artifacts/`, `prose.json`. Task state is personal; knowledge is shared. |
| D3 | Migration | **Opt-in prompt per project.** A one-time banner, "Make this board local", adds the `.gitignore` entries and runs `git rm -r --cached` on the local paths, so files stay on disk and the change is left staged for the user to commit. New projects start local. Nothing touches git without consent. |
| D4 | Data safety | **Accept the risk.** Microtasks are disposable working state, and the external ticket is the durable record. No snapshots or sync folder. `git clean -xdf` / a fresh clone loses the board, which is documented. |
| D5 | Link anchor | **A workstream binds to an external item.** One ticket = one workstream, and microtasks are `<tag>-n`. This reuses the grouping, color, Streams view, dependsOn and numbering. |
| D6 | Tag naming | **The external key is the default tag; the user can override it.** Jira `PROJ-123`, Linear `ENG-42`, GitHub `<repo>-<n>` (`#` sanitized). Collisions get a suffix. |
| D7 | Lifecycle | **Badge + suggest archive.** The workstream shows the ticket's status category. When the ticket is done or canceled and all local cards are done, Kleron offers **Archive**, which hides the workstream from the board and Streams view (restorable). Nothing auto-hides. |
| D8 | Direction | **Pull only.** Kleron reads title, body, acceptance criteria / checklist, status, type and children. Kleron needs no write scopes. Write round-trips are left to agents with the vendor MCP. |
| D9 | Mechanism | **A Kleron-owned normalized model + native per-vendor adapters** in main. Deterministic, so it can drive the UI without an agent. |
| D10 | Providers v1 | **GitHub Issues, Linear, Jira Cloud, Link-only (any URL).** Jira Data Center, Azure DevOps and GitLab come later. |
| D11 | Connections | **Credentials are global** (Settings → Kanban → Integrations, via `SecretsService`). **Defaults are per project** (provider + scope: Jira site/project, Linear team, GitHub repo inferred from the git remote), and they feed the "My issues" picker. Pasted URLs always resolve. |
| D12 | Linking UX | **Paste + "My issues" picker.** Paste a URL or key (Manage Workstreams, command palette, chat slash command), or pick from issues assigned to you. Either creates a bound workstream pre-filled from the ticket. |
| D13 | Refresh | **On focus with a TTL, plus manual.** Bound tickets refresh when the Kanban panel or a bound card gains focus and the cache is older than ~5 min, on card start (fresh agent context), and on an explicit Refresh. No background polling. |
| D14 | Agent context | **Auto-inject + MCP read.** Starting or pinning a card in a bound workstream appends the parent ticket (key, title, status, body/AC) from the cache through the existing card context builder. `kleron_kanban_get_card` and `kleron_workstream_list` return the snapshot. |
| D15 | Seed cards | **Offered as triage items.** On bind, the ticket's existing sub-tasks/sub-issues and markdown checklist items become `triage` cards in the new workstream with a new `triageKind: 'imported'`. This is a one-shot import with no ongoing sync. |
| P1 | Card slideout | **A read view by default with quick-edit chips.** The header shows title + **Edit**. Status, priority, workstream, labels and agent/effort are badges that open the same `USelectMenu` and save immediately. Bound cards show a parent-ticket strip, and the body renders as markdown. **Edit** swaps in the current form + `MarkdownEditor`, and the in-form Preview toggle goes away. |
| P2 | Exit animation | **Red tint + collapse for delete/archive; neutral fade + collapse for moves out of view.** Bulk removals over a threshold are staggered and capped, so the DOM sheds over several frames. `prefers-reduced-motion` → instant. |
| P3 | Manage Workstreams | **List → detail; type config moves to Settings → Kanban.** A searchable list with Active / Archived, a bound-ticket badge per row and **Link ticket**. Selecting a row opens a detail view that mirrors P1 (read view with the ticket snapshot and card counts, then **Edit**). |
| P4 | Fire To Do | **Removed entirely**, along with its swarm-dispatch feature (see A1). |
| P5 | Open board folder | **Removed** (button, palette command, preload, IPC). |
| P6 | Triage section | **Collapsed by default** (new setting, default off) with a height cap and internal scroll. |
| P7 | Context menu | Right-click on a card (board and Streams view) opens the same action set as `KanbanCardPopover`. |

## 4. Standardization: why a Kleron-owned model

### 4.1 Landscape

| Tool | Hierarchy | Status category (normalization key) | API | Official MCP | Local auth |
|---|---|---|---|---|---|
| Jira Cloud | Epic → Story/Task/Bug → Sub-task (`parent`) | `statusCategory.key`: `new` / `indeterminate` / `done` | REST v3 (body is ADF) | Atlassian Rovo MCP (remote, OAuth 2.1, Cloud only) | site + email + API token (Basic) |
| Linear | Initiative → Project → Issue → Sub-issue | `state.type`: `triage` / `backlog` / `unstarted` / `started` / `completed` / `canceled` | GraphQL (markdown body) | Official remote MCP | Personal API key |
| GitHub | Issue types, sub-issues, milestones; Projects v2 Status | `state` + `state_reason`: `completed` / `not_planned` | REST + GraphQL (markdown body) | Official GitHub MCP | Reuse `gh auth token`, else a PAT |
| Azure DevOps (later) | Epic → Feature → Story → Task | state category: Proposed / InProgress / Resolved / Completed / Removed | REST | Microsoft ADO MCP | PAT |
| GitLab (later) | Epic → Issue → Task | `opened` / `closed` | REST + GraphQL | — | PAT / `glab` |

Every tool has a coarse **status category** under its custom workflow, at least one parent → child level, a stable **key** and a **web URL**. Kleron normalizes those and nothing else.

### 4.2 Rejected

- **OSLC (OASIS OSLC-CM):** the only formal interop standard. It is RDF/linked-data, enterprise ALM, and not exposed by Jira Cloud, Linear or GitHub. We take its principle (link, don't copy) and drop the wire format.
- **Unified ticketing APIs (Merge.dev, Unified.to):** a cloud middleman with per-seat cost, which breaks local-first.
- **Vendor MCP as the only mechanism:** no deterministic UI (badges, picker, context injection need no agent turn). It remains the write path for agents (D8).
- **Two-way sync, or pushing microtasks out:** contradicts "microtasks are mine" and is where vendor differences hurt most.

### 4.3 Status category mapping

| `PmStatusCategory` | Jira | Linear | GitHub |
|---|---|---|---|
| `todo` | `new` | `triage`, `backlog`, `unstarted` | `open` |
| `in-progress` | `indeterminate` | `started` | `open` + linked to an open PR (optional, later) |
| `done` | `done` (resolution ≠ Won't Do) | `completed` | `closed` + `completed` |
| `canceled` | `done` + a Won't Do / Duplicate resolution | `canceled` | `closed` + `not_planned` / `duplicate` |
| `unknown` | — | — | — (also the link-only provider) |

The vendor's own status name is always kept for display (`statusName`); the category drives logic (D7 archive suggestion, badge color).

## 5. Data shapes (frontloaded)

New file `src/shared/pm.ts`:

```ts
export type PmProviderId = 'github' | 'linear' | 'jira' | 'link'
export type PmStatusCategory = 'todo' | 'in-progress' | 'done' | 'canceled' | 'unknown'

/** Stable pointer to an external item. Persisted on the workstream. */
export interface PmRef {
  provider: PmProviderId
  /** Display key: 'PROJ-123', 'ENG-42', 'owner/repo#147', or a user label for link-only. */
  key: string
  url: string
  /** Jira site host, GitHub owner/repo, Linear workspace — whatever the adapter needs to re-fetch. */
  scope?: string
}

export interface PmChecklistItem { text: string; done: boolean }

export interface PmItemSummary {
  ref: PmRef
  title: string
  statusName: string
  statusCategory: PmStatusCategory
  type?: string            // 'Story', 'Bug', 'Epic', issue type…
  assignee?: string
  updatedAt?: string
}

/** Cached pull. Never written back. */
export interface PmItemSnapshot extends PmItemSummary {
  bodyMarkdown: string     // Jira ADF converted in the adapter
  checklist: PmChecklistItem[]   // parsed from the body
  parent?: PmItemSummary
  children: PmItemSummary[]      // sub-tasks / sub-issues
  fetchedAt: string
}
```

Additions to `Workstream` (`src/shared/kanban.ts`):

```ts
external?: PmRef        // D5
archivedAt?: string     // D7, ISO; absent = active
```

`KanbanTriageKind` gains `'imported'` (D15). Its color goes in `utils/kanbanMeta.ts` (fixed ramp, per [[spec-theme-token-layer]]).

Main-side adapter contract (`src/main/services/pm/types.ts`):

```ts
export interface PmAdapter {
  id: PmProviderId
  /** Pure: recognise a pasted URL or key. Never hits the network. */
  parseRef(input: string, defaults?: PmProjectDefaults): PmRef | null
  fetch(ref: PmRef): Promise<PmItemSnapshot>
  listAssigned?(scope: PmProjectDefaults): Promise<PmItemSummary[]>
  authStatus(): Promise<{ ok: boolean; remedy?: string }>
}
```

A single `PmService` owns the adapter registry, the TTL cache and errors (classified per `errorStrategy.ts`: an offline refresh is a transient, so the stale snapshot stays quiet; bad credentials report once with an **Open settings** action). Snapshots are cached in **per-project SQLite** (beside the task ↔ worktree bindings) and not in `workstreams.json`, so refreshes cause no file-watcher churn.

The link-only adapter's `parseRef` accepts any `http(s)` URL; `fetch` returns the stored ref with `statusCategory: 'unknown'` and no body.

## 6. Settings & tiers

| Key | Default | Tier | Notes |
|---|---|---|---|
| `kanban.triageAutoOpen` | `false` | `'ungated'` // sub-setting of kanban.showTriageSection | P6 |
| `kanban.integrations.enabled` | `true` | `{ min: 'nimble' }` // ticket linking is a dev workflow | Gates Part B UI + MCP fields |
| `kanban.integrations.refreshTtlMinutes` | `5` | `'ungated'` // sub-setting of integrations | D13 |
| `kanban.integrations.github.useGhCli` | `true` | `'ungated'` | Reuse `gh auth token` |
| secrets `pm.linear.apiKey`, `pm.jira.apiToken` | — | — | via `SecretsService` |
| `kanban.integrations.jira.site`, `.email` | `''` | `'ungated'` | |
| Project defaults (provider, scope) | — | — | Stored per project with the other project-scoped settings |
| Workstream type config | (moved) | unchanged | P3: from the slideout into Settings → Kanban |
| `kanban.swarmConcurrency` | **removed** | — | P4 |

Every new key is wired into `SettingsKanban.vue` (Integrations section) per the settings rule, and command palette entries ship with each feature (standing policy).

## 7. Part A details

- **A1 Remove Fire To Do.** Delete `KanbanSwarmDialog.vue`, `useSwarmDispatch` (+ test), the toolbar button, `kanban:fire-todo` (`src/shared/commands.ts:741-744`, `1189`), shortcut `kanban.fireTodo` (`src/shared/shortcuts.ts:83`, `190`), the `App.vue:655-674` handler, `kanban.swarmConcurrency` (types/defaults/metadata/SettingsKanban), and the `components.d.ts` entry.
- **A2 Remove Open board folder.** Toolbar button, `kanban:open-board-folder` (`commands.ts:771-774`), `useKanbanCommands.ts:201-212`, preload `kanbanOpenBoardFolder`, IPC `kanban:openBoardFolder` (`src/main/ipc/kanbanHandlers.ts:71-77`).
- **A3 Triage.** The open state comes from `kanban.triageAutoOpen` instead of `ref(true)` (`KanbanTriageSection.vue:2`) and stays sticky for the session across remounts. Cap the content at ~`max-h-48` with internal scroll so the board row keeps its height.
- **A4 Context menu.** Extract the popover's item builder into `useKanbanCardActions` (already exists; extend it). Then wrap `KanbanCard` and the Streams row in `UContextMenu` with the same items. Per [[reuse-kanban-card-popover]], it is the same action set, not a thin subset.
- **A5 Exit animation.** `TransitionGroup` around the keyed card `v-for` (`KanbanColumn.vue:220-234`). The store records removal intent (`delete` | `move`) per taskId before `refresh()`, so the leave hook picks red or neutral. Stagger and cap bulk leaves, and honor reduced motion. Streams view gets the same fade on rows where the virtualizer allows; otherwise it stays instant (documented).
  **Implementation note (WS30-4):** Streams view rows stay instant — the virtualizer recycles rows by index, so a leave transition would animate the wrong row; only the board columns animate.
- **A6 Card read view + quick-edit chips** (P1). The read view is a new component; `KanbanCardEditor` becomes the Edit mode and loses its Preview toggle.
- **A7 Manage Workstreams restructure** (P3). This also fixes the audit findings: raw `<button>` color swatches → a Nuxt UI control; `USelect` → `USelectMenu` for consistency; aria-labels on icon buttons; the project-override switch gets a confirm and joins the Save flow; a selected-row state; `type-section-label` for section labels; no hand-built `<ul>` (use the house list pattern).

## 8. Part B flows

1. **Connect:** Settings → Kanban → Integrations. Each provider shows status (`authStatus`) and a remedy. GitHub works with zero setup when `gh` is authenticated.
2. **Link:** paste or pick → `parseRef` → `fetch` → create the workstream (tag = key, overridable; name = ticket title; color auto) → offer the D15 triage import.
3. **Work:** cards in the workstream are `PROJ-123-n`. Card start / pin injects the parent snapshot (D14). The read view (P1) shows a parent-ticket strip with status badge + open-in-browser.
4. **Refresh:** D13. A stale or offline snapshot shows a muted "as of" time; nothing blocks.
5. **Close out:** ticket `done`/`canceled` + all cards done → the workstream row offers **Archive** (D7).
6. **Write-back** stays with agents through vendor MCP servers. Kleron surfaces the ticket URL and key so agents can address it.

MCP surface: `kleron_workstream_list` / `kleron_kanban_get_card` include `external` + a compact snapshot (title, statusName, statusCategory, url, fetchedAt; the body only on `get_card`). `kleron_workstream_create` accepts `externalUrl` to bind via `parseRef`, so an agent can set up a ticket workspace. No `refresh` tool in v1, since card start already refreshes.

## 9. Cards (WS30)

| Card | Title | Release | Depends on |
|---|---|---|---|
| WS30-1 | A1 + A2: remove Fire To Do / swarm dispatch and Open board folder | 0.26.x | — |
| WS30-2 | A3: triage collapsed by default + height cap | 0.26.x | — |
| WS30-3 | A4: card context menu via shared action builder | 0.26.x | — |
| WS30-4 | A5: exit animations with removal intent | 0.26.x | — |
| WS30-5 | A6: card read view + quick-edit chips | 0.26.x | 3 |
| WS30-6 | A7: Manage Workstreams list → detail; type config → Settings | 0.26.x | — |
| WS30-7 | B: local board: `.gitignore` for new projects + opt-in migration banner (D1–D3) | 0.27.0 | — |
| WS30-8 | B: `src/shared/pm.ts`, `PmAdapter`, `PmService`, SQLite snapshot cache, link-only adapter | 0.27.0 | — |
| WS30-9 | B: workstream `external` + `archivedAt`, tag-from-key, archive/restore, MCP fields | 0.27.0 | 8 |
| WS30-10 | B: GitHub adapter (`gh` token reuse, sub-issues, checklist parse) | 0.27.0 | 8 |
| WS30-11 | B: Linear adapter | 0.27.0 | 8 |
| WS30-12 | B: Jira Cloud adapter (ADF → markdown, statusCategory + resolution) | 0.27.0 | 8 |
| WS30-13 | B: Settings → Kanban → Integrations + per-project defaults | 0.27.0 | 8 |
| WS30-14 | B: Link UX: paste resolver, "My issues" picker, palette command, slash command | 0.27.0 | 6, 9, 13 |
| WS30-15 | B: agent context injection + snapshot in MCP tools | 0.27.0 | 9 |
| WS30-16 | B: refresh on focus with TTL, status badges, archive suggestion | 0.27.0 | 9 |
| WS30-17 | B: seed import → `triageKind: 'imported'` | 0.27.0 | 9, 14 |

WS30-1..4, 6, 7 and 8 can start in parallel; WS30-5 waits on WS30-3 for the shared action builder. WS30-1 and WS30-2 both edit `SettingsKanban.vue` and the settings metadata, so land them one after the other. Watch for overlap in `src/shared/kanban.ts`, `SettingsKanban.vue`, settings metadata and `commands.ts`, and serialize cards that touch the same file.

## 10. Risks & checks

- **Tag validation:** confirm `WorkstreamService` accepts `PROJ-123` as a tag and that nothing parses `workstreamId` by splitting on the *first* hyphen (`PROJ-123-3`).
- **Jira ADF → markdown** fidelity: handle a minimal node subset (paragraph, heading, lists, taskList, code, link, mention as text), and degrade unknown nodes to text.
- **`git rm --cached` from the banner** must go through the existing git service against the PM root, and leave the change staged and uncommitted.
- **Stale docs/memory:** the "PM files are tracked" assumption appears in [[project-management-layer]], `KanbanService.ts:4` / `kanban.ts:4-5,242` comments, and agent memory. Update them when card 7 lands.
- **Kleron's own repo** keeps tracked cards until the banner is accepted. That is a user choice, not a migration default.
- **Rate limits:** focus-TTL refresh batches per provider (one GraphQL query for all bound Linear issues, `search` for Jira, GraphQL `nodes` for GitHub).

## 11. Out of scope / later

Writing back to any provider · Jira Data Center, Azure DevOps, GitLab adapters · multi-machine board sync or snapshots (D4) · webhooks · binding a card (not a workstream) to its own ticket · mirroring the external hierarchy beyond parent + children · showing teammates' microtasks.

## Related

[[spec-kanban-sync]] (superseded) · [[workstreams]] · [[project-management-layer]] · [[inline-card-panel]] · [[spec-experience-modes]]
