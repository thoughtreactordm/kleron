---
title: Workstreams
created: '2026-06-12T16:00:35.824Z'
updated: '2026-06-12T16:00:35.824Z'
---
> Status: **approved design** (2026-06-12). Workstreams add a higher-order grouping bucket to the kanban — JIRA Epic/Story style — plus a stable per-card static tag (`WA-12`) and a new tabular "Streams" view. Part of the [[project-management-layer]]. Implementation is broken into the cards W1–W6 (Phase W, branch `0.9/w-workstreams`).

## Context

Kanban cards are currently flat: a card has a column, priority, labels, and ad-hoc orchestration meta (`effort`/`agent`/`branch`/`dependsOn` in `card.extra`). There is no higher-order grouping. **Workstreams** add a bucket that (a) groups related cards, (b) tags each card with a stable, human-readable static ID (`WA-12` = the 12th task assigned to Workstream A), and (c) drives a new tabular **Streams** view alongside the existing board. A card belongs to **one** workstream and may **depend on many** workstreams.

## Locked design decisions

| Area | Decision |
|---|---|
| Numbering scope | **Decimal = flat label format, not hierarchy.** All workstreams are siblings. Alpha / Integer / Decimal only govern how the tag suffix renders |
| Static ID on reassign | **Re-sequences.** Moving a card A→B retires `WA-12` and allocates the next free `WB-n`. IDs are relational/orchestration *tags*, not identity (cards already carry a ULID `taskId`). Retired numbers are never reused |
| Force + quick-add | When `forceAssignment` is on, the inline title-only quick-add auto-assigns the **last-used** workstream (editable after); the full edit modal shows a **required** selector |
| Config scope | **Global defaults** in settings; **per-project override** in git-tracked `.kleron/workstreams.json` (`config` key), gated by `workstreams.allowProjectOverride`. First per-project override mechanism in the app — kept scoped, not a general framework |
| Storage | Workstream registry + per-stream card counters live in `.kleron/workstreams.json` (git-tracked, lazy-created on first write, like `board.json`) |
| Card fields | First-class typed fields on `KanbanCard` (precedent: `triageKind`): `workstream`, `workstreamId`, `workstreamDependsOn` — round-tripped in frontmatter, omitted when empty |
| Views | Toolbar toggle Board ⇄ Streams. Streams = one `UCollapsible` per workstream wrapping a Nuxt UI `UTable`; `columnVisibility` makes columns user-customizable (persisted pref) |
| MCP | Extend `kleron_kanban_create_card`/`update_card` with `workstream` + `workstreamDependsOn`; add `kleron_workstream_list` (auto), `kleron_workstream_create`/`update` (gated) |
| Force gating nuance | `kleron_workstream_create` carries a `humanInstructed?` flag (mirrors done-gating). Auto-fallback minting (single card found no home) **always prompts**; explicitly-requested scaffolding (`humanInstructed:true`) takes a single standard approval — no per-stream prompt storm |

## Verified reuse (do not rebuild)

- **Service pattern**: `src/main/services/KanbanService.ts` (Electron-free, atomic writes, frontmatter round-trip via `card.extra`) — model `WorkstreamService` on it.
- **Watcher pattern**: `src/main/services/KanbanWatcher.ts` (chokidar → broadcast) — clone for `WorkstreamWatcher` → `workstreams:changed`.
- **Settings 6-touchpoint**: schema (`src/shared/settings/{types,metadata,defaults}.ts`) → `SettingsProjectManagement.vue` (computed get/set on `useSettingsStore`, `v-show="vis(key)"`) → `useSettingsSearch.ts`.
- **Gating**: `gateOr()` / `gatedApproval()` in `KleronMcpService.ts`; `humanInstructed` precedent is the existing done-gating on `update_card`.
- **Store**: `src/renderer/src/stores/kanban.ts` (snapshot + `kanban:changed` subscription, optimistic moves) — add workstream getters + registry subscription here.

---

## Data model — `src/shared/kanban.ts`

New typed card fields (all optional, omitted from frontmatter when empty):

- `workstream?: string` — tag of the assigned workstream (e.g. `WA`). One per card.
- `workstreamId?: string` — re-sequenced static tag id (e.g. `WA-12`).
- `workstreamDependsOn?: string[]` — workstream tags this card depends on (many).

New types + constants:

- `WorkstreamNumberingModel = 'alpha' | 'integer' | 'decimal'`
- `Workstream` — `{ tag, name, description?, color?, order, cardCounter, dependsOn? }`
- `WorkstreamConfig` — `{ typeName, typeInitial, numberingModel, forceAssignment }`
- `WorkstreamStore` — `{ version, config?, workstreams: Workstream[] }`
- `WORKSTREAMS_FILE = 'workstreams.json'`, `WORKSTREAMS_CHANGED_CHANNEL = 'workstreams:changed'`

## Storage — `.kleron/workstreams.json`

```jsonc
{
  "version": 1,
  "config": {                 // present ONLY when project override is unlocked
    "typeName": "Phase", "typeInitial": "P",
    "numberingModel": "integer", "forceAssignment": true
  },
  "workstreams": [
    { "tag": "WA", "name": "Authentication", "color": "blue",
      "order": 0, "cardCounter": 12, "dependsOn": [] }
  ]
}
```

- `cardCounter` increments on each assignment; static id = `${tag}-${cardCounter}`. Reassigning pulls the **target** stream's next counter; the source is not decremented (no reuse).
- **Config resolution**: effective config = project `config` when global `workstreams.allowProjectOverride` is true AND the file carries a `config`; otherwise the global settings defaults apply.

## Tag generation (numbering models)

Tag = `typeInitial` + suffix derived from the workstream's ordinal:

- **alpha** — bijective base-26: 1→A, 26→Z, 27→AA, 28→AB (so the 28th workstream = `WAB`).
- **integer** — `W1`, `W2`, …
- **decimal** — auto-increments the integer major (`W1`, `W2`); the user may manually enter a `major.minor` subsection (`W2.4`). Flat — siblings sort by numeric parse.

## Settings (global defaults), group `projectManagement`

- `workstreams.enabled` (bool, `false`)
- `workstreams.typeName` (string, `"Workstream"`)
- `workstreams.typeInitial` (string, `"W"`)
- `workstreams.numberingModel` (enum alpha|integer|decimal, `"alpha"`)
- `workstreams.forceAssignment` (bool, `false`)
- `workstreams.allowProjectOverride` (bool, `true`)

Per-project override (unlock + edit `config`) surfaces in the workstream manager / kanban toolbar, **not** in global settings.

## UI

- **Card** (`KanbanCard.vue`): top badge = workstream tag + name (`WA · Authentication`, stream color); bottom chip = static id `[WA-12]`; `workstreamDependsOn` as small "depends-on" chips (informational in v1).
- **Edit modal** (`KanbanCardEditModal.vue`): workstream `USelect` (required when forced) + multi-select for `workstreamDependsOn`.
- **Quick-add** (`KanbanColumn.vue`): force-on → auto-assign last-used workstream, editable after.
- **Streams view** (`KanbanStreamsView.vue`): toolbar segmented toggle Board ⇄ Streams; one `UCollapsible` per workstream wrapping a `UTable` (columns: static id, title, status, priority, agent, deps, updated) with `columnVisibility` persisted to `workstreams.streamsColumns`.
- **Manager**: CRUD workstreams (name, color, description), reorder, per-project override unlock.

## MCP — `KleronMcpService.ts`

- Extend `kleron_kanban_create_card` / `kleron_kanban_update_card` with `workstream` (tag) + `workstreamDependsOn`.
- `kleron_workstream_list` (auto-allowed) → effective config + workstreams.
- `kleron_workstream_create` / `kleron_workstream_update` (gated via `gateOr`).
- **Force flow**: force-on + `create_card` without `workstream` → instructive error telling the agent to assign an existing stream or create one.
- **Confirmation nuance**: see locked decisions — `humanInstructed` distinguishes auto-fallback minting (always prompts) from explicit scaffolding (single approval).

## Main services

- `src/main/services/WorkstreamService.ts` — read/write the registry, resolve effective config, generate tags, allocate/re-sequence counters, CRUD, lazy-create.
- `src/main/services/WorkstreamWatcher.ts` — chokidar clone → `workstreams:changed`.
- `KanbanService` round-trips the three new card fields and calls `WorkstreamService` to allocate `workstreamId` on create/reassign.
- `workstreamHandlers.ts` IPC + preload bridge.

---

## Cards (Phase W — branch `0.9/w-workstreams`)

| Card | Scope | Depends on |
|---|---|---|
| [[W1 — Workstream data model, service & storage]] | shared types, `WorkstreamService` (+ Watcher), `KanbanService` round-trip, IPC/preload | — (foundation) |
| [[W2 — Workstream settings & per-project override]] | settings schema (3 files), `SettingsProjectManagement.vue`, search | W1 |
| [[W3 — Workstream MCP tools & force enforcement]] | `KleronMcpService.ts` | W1 |
| [[W4 — Workstream card rendering, edit modal & quick-add]] | kanban store, `KanbanCard.vue`, edit modal, `KanbanColumn.vue` | W1 |
| [[W5 — Streams view (Board ⇄ Streams toggle)]] | `KanbanPanel.vue`, `KanbanToolbar.vue`, `KanbanStreamsView.vue` | W4 |
| [[W6 — Workstream manager UI]] | toolbar, manager component, `useKanbanCommands.ts` | W4 |

**Waves:** W1 first. Then W2 / W3 / W4 in parallel (disjoint files). W5 and W6 after W4, **serialized** (both touch `KanbanToolbar.vue`/`KanbanPanel.vue`). Each card ships its own palette/shortcut/settings touchpoints per standing policy.
