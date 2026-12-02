---
title: 'Spec: Settings collections'
created: '2026-11-30T21:07:55.000Z'
updated: '2026-11-30T21:07:55.000Z'
---
# Spec: Settings collections

**Status:** audit and roll-up, 2026-11-30. The five specs it links are locked; none are carded yet. **Source:** three read-only delegate passes (claude:haiku) over all 28 tabs in `src/renderer/src/components/settings/`. Line refs are from those passes; spot-check them before acting.

The mocks named in these specs (`scripts/mocks/routing-settings`, `settings-collections`, `settings-inventories`, `settings-providers`, `settings-overrides`) are kept local and not committed. Each spec describes what its mock shows.

## The shell (consistent)

- A `USlideover`, then `SettingsContent`, with a `UNavigationMenu` sidebar grouped by `SETTINGS_SECTION_CATEGORIES`. There are 28 tabs. Search hides the sidebar and stacks every matching tab, passing `filter` to each.
- `SettingsSection` provides an `h2` title and a description, plus scoped `:deep([data-slot=root])` CSS that turns every Nuxt UI form field into a striped two-column label/control row. This is the de facto row system, and it is coupled to Nuxt UI internals.
- Group labels inside a tab are a hand-written `<p class="type-section-label">`. Margins and description styles vary (`mb-1/2/4`, `mt-8` vs `space-y-8` vs `USeparator`, `text-xs` vs `type-supporting`).
- The tab component map in `SettingsContent.vue:143-172` is maintained by hand, separately from `SETTINGS_SECTIONS`.

## The six kinds of collection (grouped by data shape, not by UI)

### 1. A fixed set of named things, each with its own config
The items are known ahead of time. You configure them; you never add or remove them.

| Where | Items | Current pattern |
|---|---|---|
| Providers | OpenRouter / Anthropic / Vercel / Other | UCard per provider, hand-written `<label>`s, SecretInput (explicit Save) mixed with base-URL fields that save instantly |
| Agent runtimes | Claude, Codex+Cursor, Antigravity, Kiro, local loop | 5 stacked sections, about 20 controls, no sub-navigation, 5 different heading margins |
| Accounts | sign-in state per brand | hand-written `divide-y` bordered list (the only one in the app) |
| Wellbeing presets | 4 timers | stacked sections + `USeparator` |
| Notifications | 5 types × desktop/phone | the same switch block twice (a matrix laid out as two lists) |
| Squad caps / pings | 7 caps, 4 pings | form-field rows |
| Layout | panel and Hub flags | switch list **generated from metadata** (the only tab that generates its rows) |

### 2. Things you create (create / edit / delete)
| Where | Items | Current pattern |
|---|---|---|
| Routing | profiles | **UTabs per profile** + an inline editor card (8 fields + tier ladder + 2 modals). Delete confirms. 824 lines |
| Preview | build configs | hand-written bordered `div`s with inline inputs, `:key=idx`, **delete without confirmation** |
| Wellbeing | custom timers (max 5) | hand-written bordered boxes with inline editors, **delete without confirmation** |
| Language servers | user LSP entries | **modal add**, but **no edit or delete** once added |
| Squad | Familiars | delegated to `hub/SquadList.vue` (not audited) |

### 3. Ordered lists
| Where | Items | Current pattern |
|---|---|---|
| Routing | tier ladder (models per tier) | bordered div rows, up/down arrows, USelectMenu to add, plain-text empty state |
| Delegation | decision transports | switch rows + Test button + up/down arrows inside a UCard |

The same need is built by hand twice, with different construction, add flow and empty state.

### 4. Plain lists of strings (already consistent)
Delegator command allowlist, always-allowed MCP tools, Artifacts network allowlist: all use `UInputTags`. The only drift is the clear action, labelled "Reset to defaults" in one place and "Revoke all" in another, each with a different icon.

### 5. Discovered or read-only inventories with actions
| Where | Items | Current pattern |
|---|---|---|
| Ollama | installed models | UCard per model, star for default, update/delete, dashed-box empty state, hand-written banner card |
| Bridge, MCP library | external MCP servers | UCard per server (read-only), dashed-box empty state, hand-written warning box instead of UAlert |
| Widgets | built-in, custom, skipped | bordered rows, **custom coloured section headers**, **ignores the search filter** |
| Storage | categories, then chats | **UTable with expanding rows**, inside which **UCollapsible rows**: two expansion mechanisms in one feature |
| Squad | memories | UCard per group with a **hand-built `ul` table** inside; opens the file in the editor; delete confirms |
| Language servers | installed / not installed | UCard per server + a collapsed "Not installed" section |

### 6. A global default with per-item overrides
| Where | What is overridden | Current pattern |
|---|---|---|
| Ollama | model per feature | USelectMenu where blank means "use default"; the default is set by a star in a different list |
| Kanban | workstream type per project | **explicit Save + dirty draft** (the only deferred-save surface) inside a tab that otherwise saves instantly |
| Appearance | theme tokens | hand-built table without headers, per-row/group/all revert, "Yours" filter. The best search/filter in the app |
| Appearance | panel spacing | a select that writes the same token the token editor edits: **two editors for one override** |

## Inconsistencies that cut across tabs

- **Save model:** saves instantly almost everywhere. Exceptions: SecretInput (explicit), the project override (explicit + dirty), theme overrides (debounced 300 ms), tag inputs (commit on blur).
- **Delete confirmation:** a modal for Ollama, Routing, Storage and Memory; none for build configs or custom timers; Revert all has none, deliberately.
- **Empty states:** dashed box (Ollama, MCP, Widgets), plain text (Routing ladder, LSP, Memory), or none (Preview, Artifacts, Wellbeing timers).
- **Dependent controls:** disabled in Wiki, Editor and Routing (which also uses an opacity wrapper); hidden with `v-if` in Prose and Language servers, which also drops them from search.
- **Containers:** Wiki and Prose wrap the whole tab in a UCard, other tabs are flat, and some put each group in its own card.
- **Numeric inputs:** `UInput type=number` vs `UInputNumber`. Some setters clamp the value and some don't.
- **Status presentation:** UAlert with actions (Runtimes), a hand-written banner UCard (Ollama), badges (Accounts).
- **Links:** `<a class="underline">`, a hand-written `<button>`, or `UButton variant=link`.
- **Duplicated code:** `WORKING_DIR_ITEMS` ×3, group-visibility computeds ×3+, the opacity-dim wrapper ×3.
- **Rule violations noticed along the way:** a bare `catch {}` in `SettingsRouting.vue` `loadStatus`; `v-if`+`v-show` on the same element (Appearance, Prose); a `vis('appearance.panelSpacing')` key that may not exist.

## Possible common ground (hypotheses to test in the app)

Five primitives might cover all six kinds of collection:

1. **Row list for fixed sets (kind 1).** One row per item, showing a status badge and a one-line summary; clicking opens its config (drill-down or inline expansion). This replaces stacked sections, `divide-y` lists and cards per provider. It could be generated from metadata, as Layout already is.
2. **Collection editor for things you create (kind 2).** A list on the left, a detail view on the right (or a drill-down at narrow widths). One shared add / duplicate / delete-with-confirm flow, plus a shared empty state. Candidates: routing profiles, build configs, custom timers, LSP entries, and Familiars.
3. **Ordered list (kind 3).** One component for reordering (arrows, or drag later) with a slot for per-row controls. Used by the tier ladder and decision transports.
4. **Inventory table (kind 5).** UTable with a status column, an actions column, row expansion and a shared empty state. Used by Ollama models, MCP servers, widgets, storage and memories.
5. **Override row (kind 6).** The value shows as "Default" or as "Overridden", with a revert button, in one save model. The token editor's revert pattern is the reference.

Keep as-is: `UInputTags` for string lists (just unify the clear verb and icon).

Rules to settle at the same time: one save model (instant, except secrets), always confirm before deleting user-created entities, one empty-state component, hide or disable dependent controls (pick one), and one container convention.

## Questions to settle in the app

- Tabs that are dense because they are big, rather than because they hold collections (Editor 29 controls, Chat 22, Runtimes about 20): would sub-pages inside a tab help, or is search enough?
- Should Routing (824 lines) leave the settings slideover entirely and become its own panel?
- Does the slideover's 920 px width cap rule out a list-plus-detail layout, or would a drill-down work at that width?

---

## Outcome (2026-11-30): specs per kind

| Kind | Spec | Status |
|---|---|---|
| 2. Things you create (large) + 3. ordered lists | [[spec-settings-routing]] (RS0–RS16) | locked |
| 2. Things you create (small) | [[spec-settings-small-collections]] (SC, PV, WB) | locked |
| 5. Discovered inventories | [[spec-settings-inventories]] (IN1–IN6) | locked |
| 1. Fixed sets of named things | [[spec-settings-providers]] (PR1–PR12) | locked |
| 6. Global default + per-item override | [[spec-settings-overrides]] (OV1–OV7) | locked |
| 1, 2 and 5 on one tab: the Squad tab (missed above) | [[spec-settings-squad]] (SQ1–SQ9) | decided, mock pending |
| 4. Plain lists of strings | already consistent (`UInputTags`); only the clear verb and icon need unifying | n/a |

## Shared building blocks that came out of it

- **RS0 row selector:** `:has(> [data-slot='wrapper']:first-child > [data-slot='labelWrapper'])` (`settings-inventories/FixedSettingsSection.vue`).
- **`InventoryList`:** groups, an add row, a filter, consistent states, expand-in-place or `drill`. It absorbs `ExpandList`. The Routing profile list is the same thing in drill mode.
- **Drill-down shell:** the breadcrumb title (RS6a) plus the direction-aware slide and return glow (RS6b).
- **`StatusDot`:** for real run-time status only (IN3).
- **`OverrideField`:** the inherited-value hint plus ↺ (OV1).
- **Rules:** one visible control per row, with a conditional action left of its status (IN2). Undo when a single item can be restored, otherwise confirm, and always confirm bulk actions (SC4/IN6, refined in OV5). Instant save, except lsp.json entries, which are validated as a whole. `UInputNumber` with a built-in clamp for every number.
- **Navigation:** `openSettingsAt` and the settings-navigation store need a target inside a section (profile, brand, row), shared by search (RS14) and deep links (the Add key toast).

## Suggested build order

1. **RS0 selector fix,** done in place and checked against every tab with screenshots.
2. **Shared components:** `InventoryList`, `StatusDot`, `OverrideField`, the drill shell, and section+item navigation targets.
3. **Small collections:** Wellbeing timers, then Preview build configs. These are the cheapest proof of `InventoryList`.
4. **Inventories:** Widgets → MCP → Storage → Ollama (with the pull row) → Language servers (needs the edit/remove IPC).
5. **Routing,** plus the Delegation moves (budgets out, transports in, the TypeSafe key in).
6. **Providers merge.** This changes section ids, so it comes after the shared navigation targets.
7. **Override rows:** Ollama per-feature, then the workstream partial-override storage migration.
