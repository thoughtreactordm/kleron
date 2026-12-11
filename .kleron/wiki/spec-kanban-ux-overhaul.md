---
title: Kanban UX & UI Overhaul (WS51)
created: '2026-12-06T03:39:30.013Z'
updated: '2026-12-06T03:39:30.013Z'
---
# Kanban UX & UI Overhaul (`WS51`)

Design spec for the Kanban panel UX & UI transformation on `0-29-0/integration` (building on [[spec-kanban-v2]]). Validated interactively through artifact mocks (`Kanban UX & UI Transformation Mock`, v1–v12).

## Design Principles & Kleron House Conventions

> [!IMPORTANT]
> The HTML mock artifact was a structural/UX prototype, not a CSS blueprint. Every implemented component **must** adhere to Kleron's real UI patterns, Nuxt UI v4 primitives, and design motifs rather than carrying over mock-environment shortcuts:
> - **Attached / scooped popover tabs**: Use Kleron's `useTabJoin` + `TabJoinSeam` pattern (reference: `src/renderer/src/components/layout/PanelTabAdd.vue`) for anchored header popovers (Scope Deck, Properties, Filter) and keep `DockviewProviders` wrapping portaled menus so popout windows and themes work seamlessly.
> - **Nuxt UI v4 first — zero raw HTML controls**: Every control uses real `@nuxt/ui` v4 primitives (`USplitter`, `UCard`, `UBadge`, `UButton`, `UInput`, `UInputTags`, `USelectMenu`, `UDropdownMenu`, `UPopover`, `UCommandPalette`, `UTabs`, `USwitch`, `UCollapsible`, `UProgress`, `UFormField`, `UTextarea`, `UKbd`) plus shared Kleron wrappers (`PanelHeader`, `IconButton`, `LazyTooltip`, `MarkdownViewer`, `MarkdownEditor`, `CheckRunChip`).
> - **Typography & theme tokens**: Use Kleron's typography classes (`.type-panel-title`, `.type-section-label`, `.type-item-title`, `.type-supporting`, `.type-micro`), semantic theme tokens (`text-highlighted`, `text-default`, `text-toned`, `text-muted`, `text-dimmed`, `bg-default`, `bg-elevated`, `border-default`), `workstreamBadgeColor`/`workstreamDotStyle`, `kanbanStatusMeta`, and `kanbanPriorityIcon`/`kanbanPriorityColor`. Never hard-code palette hex values or add generic colored left borders on cards.
> - **Preserve existing Kanban capabilities**: Keep existing board storage/checks banners (`KanbanLocalBoardBanner`, `KanbanChecksBanner`), `KanbanCardActionDialogs`, `useKanbanCardMenu` / right-click context menu & card `⋯` actions, Familiar Squad chips & avatar drop-assign, `CheckRunChip`, worktree bindings, keyboard moves (`Alt+Arrow`), and inline rename (`F2`).
> - **WCAG & experience modes**: Preserve 24px `hit-target` / `IconButton` labels, `aria-label`s, live-region announcements, reduced-motion guards, and `tier` declarations in `src/shared/settings/metadata.ts` (`modes.test.ts`).

---

## Locked UX Decisions

### 1. Navigation: Scope Deck (No Internal Sidebar)
- Inside Kleron's Dockview shell (which already has outer edge rails + split Chat/Editor panes), Kanban avoids an internal sidebar and uses a top-left **Scope Deck** trigger (`All Work ▾` / `WS50 · Kanban v2 ▾`) powered by `UPopover` + `UCommandPalette` + `useTabJoin`/`TabJoinSeam` (1:1 `PanelTabAdd.vue` grammar):
  - Shortcut `G` opens the Scope Deck and autofocuses search.
  - Capture-phase **`1`–`9` quick-pick** digits when search is empty (`1` All Work, `2` Live & Blocked, `3` Triage, `4` Workstreams, `5+` active workstreams), plus `↑/↓/↵` navigation and `#footer` legend.
  - Inline quick actions: `+ New workstream…`, `Import external ticket…`.
- When on **All Work**, quiet ambient jump buttons in `PanelHeader` surface counts for `live` and `triage`.

### 2. Multi-Facet Filter Popover & Filter-Safe Selection
- Keep all existing board filter facets (Work state, Readiness, Updated, Priority, Effort, Agent, Labels) tucked into a compact **Filter** `UPopover` right beside the search `UInput`, surfacing active constraints in a conditional removable-chip strip with one-click **Clear all**.
- **Bug fix (selection invariant)**: `selectCard(..., 'range')` and `selectAllInColumn(...)` in `src/renderer/src/stores/kanban.ts` must operate strictly on **currently visible (scoped + filtered) cards** (never unfiltered `cardsByColumn`). Changing scope or board filters prunes any newly hidden `taskId`s from `selectedCardIds` so hidden cards can never be moved or deleted unknowingly.

### 3. Notion-Style Card Properties (Replacing `kanban.cardDensity`)
- Retire rigid `compact` / `comfortable` / `detailed` density modes in favor of user-toggled `kanban.cardProperties` (`Record<KanbanCardProperty, boolean>`), controlled via a **Properties** `UPopover` with `USwitch` rows + one-click `Minimal / Default / All` presets.
- Migrate legacy `kanban.cardDensity` values cleanly to initial `kanban.cardProperties` defaults on load.
- Properties: `id`, `workstream` (auto-hidden when scoped to a workstream or inside a workstream group), `priority` (fixed to always render independently of labels), `signals` (Blocked / Checks / Squad route-ask), `live` (worktree running / merge-ready / Familiar), `labels`, `pr`, `wave`, `ticket`, `agent`, `excerpt`.

### 4. Borderless Board, Slim Rails & Hover-Reveal In-Column Workstream Groups
- **Columns**: Sit cleanly on the base surface (no heavy column boxes), carry `kanbanStatusMeta()` icons/colors, top inline quick-add (`UInput`), and **true slim vertical-rail collapse** (~34–40px wide with rotated title, icon, count; persisted in `kanban.collapsedColumns`).
- **Cards**: Quiet `UCard variant="soft"` surfaces — title is Line 1 (no eyebrow pushing it down, no colored left border, no hover checkboxes that shift the title). Single typographic metadata footer below; only genuine attention signals (`Blocked`, failed `Checks`, Squad `Asked you`) earn a soft borderless `UBadge`.
- **Selection**: Retain exact Kleron selection visuals (`ring-2 ring-inset ring-primary bg-elevated`) and gestures (click = select, Cmd/Ctrl = toggle, Shift = range, double-click / `Enter` = open inspector, group drag). Selecting 2+ cards floats a compact **Bulk Action Bar** (`UCard` + upward `UDropdownMenu`s for Move to, Priority, Workstream, Delete).
- **In-Column Workstream Groups** (`kanban.boardGroupBy`: `'none' | 'workstream'`):
  - Clusters each column's visible cards under collapsible workstream sub-headers (`⌄ ● WS50 Kanban v2 · 2`).
  - **Flat at rest** (no nested card box); hovering the group header or dragging the group softly materializes the container wash + hairline around that group's cards with zero layout shift, revealing drag grip and select-group (`✓✓`).
  - **Dragging a group header** onto any column (or collapsed rail) moves every visible card in that workstream group together in one gesture.

### 5. Unified Non-Modal `USplitter` Card Inspector (Bottom Split ↔ Canvas Push) + Workstream Peek + Dock Tab
- No Jira-style modal overlay and no cramped right-hand drawer.
- Backed by Nuxt UI's **`USplitter`** (`reka-ui`, precedent: `src/renderer/src/components/panels/ProsePanel.vue`):
  - **Bottom Split (default)**: Vertical `USplitter` splits Board/List above and a full-width 2-column Card Inspector below (nested horizontal `USplitter` separating 66% Editorial left and 34% inline Properties right). All columns remain full-width and scrollable above; clicking a card while Bottom Split is open live-syncs the inspector.
  - **Canvas Push (`⤢` / `⤡`)**: Expands cleanly into the full Kanban panel canvas (zero backdrop; other Dockview panels untouched) with `← Back to board` and `‹ n / total ›` card steppers (`[` / `]`).
  - **Dock tab**: Opens a card as its own native Dockview panel tab (`src/shared/panels.ts` + `PanelHost.vue`).
- **Unified Inline Editing**: Replaces the separate `KanbanCardView` / `KanbanCardEditor` split:
  - Left: inline-editable title, direct **Execution / Kickoff Bar** (agent/effort kickoff when unbound; Running / Merge Ready + Open chat / Preview / Merge when bound), Markdown viewer with seamless CodeMirror `MarkdownEditor` toggle + `Insert template`.
  - Right: 100% Nuxt UI inline controls (`USelectMenu` for Status/Priority/Workstream/Agent/Effort/Repo, `UInputTags` for Labels, `USwitch` + `UInput` for Blocked/reason, wired `#parent-ticket` strip, Branch/Create/Copy, PR/Copy meta, Depends on, Timestamps).
- **Workstream Peek (`UPopover`)**: Clicking the workstream breadcrumb (`● WS50 · Kanban v2 ▾`) in either Bottom Split or Canvas Push opens a compact `UPopover` with progress bar, description snippet, Spec / Integration branch / Linked ticket links, and explicit **Scope board to WS** (or Clear scope), **Refine in chat**, and **Edit workstream** actions.

### 6. Dedicated Triage Queue, Workstreams Manager & Fluid Grouped List View
- **Triage Queue** (`G → 3`): Full-canvas triage inbox replacing the top vertical banner.
- **Workstreams Manager** (`G → 4`): Full-canvas workstream overview & manager (`UCard variant="soft"`, `UProgress`, Spec/Branch/Ticket pills, clickable stage breakdowns, reorder `↑/↓`, inline `UFormField` Create/Edit form, Refine, Summary) + scoped **Workstream Context Strip** with `UCollapsible` **Brief & Ticket** drawer reusing `KanbanWorkstreamTicketSection.vue`.
- **List View** (`UTabs variant="link"` — `Board | List`): Replaces the stacked inner-scrolling `UTable` `KanbanStreamsView.vue` with a single fluid, borderless grouped list (groupable by Status or Workstream), preserving live signals, inline inspection, and right-click context menus.

---

## Card Plan (Wave Order)

| Card | Scope | Depends On |
|---|---|---|
| **WS51-1** | Settings (`cardProperties`, `collapsedColumns`, `boardGroupBy`, `inspectorMode`, splitter sizes), legacy density migration, filter-safe selection bug fix, palette/shortcuts | — |
| **WS51-2** | Borderless Board & Columns, slim vertical-rail collapse, top quick-add, hover-reveal draggable in-column Workstream Groups, configurable `KanbanCard` + Properties popover, floating Bulk Action Bar | WS51-1 |
| **WS51-3** | Scope Deck (`PanelTabAdd` pattern), compact Filter popover + active chip strip, full-canvas Triage Queue, Workstreams Manager + scoped `Brief & Ticket` strip | WS51-1, WS51-2 |
| **WS51-4** | Unified `USplitter` Card Inspector (Bottom Split ↔ Canvas Push), 100% Nuxt UI inline inputs, Workstream Peek `UPopover`, Dockview card tab | WS51-1, WS51-3 |
| **WS51-5** | Fluid Grouped List View (replacing stacked `UTable` Streams view) + final test/a11y sweep | WS51-2, WS51-3, WS51-4 |
