---
title: 'Spec: Settings inventories'
created: '2026-11-30T21:07:55.000Z'
updated: '2026-11-30T21:07:55.000Z'
---
# Spec: Settings inventories

**Status:** locked, 2026-11-30. Not carded yet.
Mock: `scripts/mocks/settings-inventories/` (kept local, not committed). Build with `npm run mock -- settings-inventories [ollama|mcp|widgets|storage|lsp][-open]`; the sidebar switches tabs.
Related: [[spec-settings-routing]] (RS0, the drill-down list), [[spec-settings-small-collections]] (SC1–SC6, ExpandList), [[spec-settings-collections]].

An inventory is a list of things Kleron **discovers**, as opposed to things you create.

## The shared pattern

| # | Decision |
|---|----------|
| IN1 | **One `InventoryList` component** (first draft at `scripts/mocks/settings-inventories/InventoryList.vue`). It has a header (title in `type-section-label`, an optional count badge, a description), a toolbar slot, and one refresh icon button with a tooltip naming what it re-reads. Under that come a notices slot (`UAlert`s), a filter input that appears once there are more than 6 items, and then **groups**. Each group is a small muted label with a count, followed by a `UTable` that uses the shared row preset. Collapsible groups (Not installed, Skipped) start closed, and a filter match opens them. There is an `add-row` slot (the table's `body-top`) for an inline add, plus the same expand-in-place `#panel` as SC1/SC2, with one row open at a time. Only rows that can expand show a chevron and a pointer cursor. **`ExpandList` (SC2) becomes `InventoryList` with a single unlabelled group and no toolbar**, so there is one component, not two. |
| IN2 | **Row anatomy:** a leading status dot, icon or swatch, then the name with a badge for its source or kind and one line of details, then an optional summary on the right, then **one main control plus `⋯`** for everything else, then the chevron if the row expands. A row shows at most one visible control (a star, a switch, or a single action button). **A conditional action button sits right before the status or summary it relates to, inside the same right-aligned cluster, not in its own column.** That way rows without the action don't leave an awkward gap (from the Agents & providers review). |
| IN3 | **Status dots only for status that changes at run time** (locked at review). Rows with steady state lead with an icon (MCP transport, the Ollama model box, widget icons) or a swatch (Storage). Today that means LSP servers and an Ollama model while it's pulling. Settings like "disabled in the client" are badges (MCP "Disabled"), not dots. **One vocabulary,** `StatusDot`: `ok` (green), `busy` (blue, pulsing unless reduced motion is on), `idle` (grey), `attention` (amber ring), `failed` (red), `off` (hollow grey ring). The word goes in a tooltip and the aria-label. Every inventory maps its own states onto these six. Status badges only appear for states that need action ("Failed to load", "Skipped"). |
| IN4 | **One way to show each state.** Loading shows 3 skeleton rows inside the list frame. Empty uses `UEmpty` (outline, sm) with a title, a description, and actions where one exists. A failed list load shows a `UAlert` (error) with **Retry**, keeping any rows already loaded. Service and config problems show as a `UAlert` in the notices slot, with actions such as "Open file". No more dashed boxes, solid boxes or plain-text empty states. |
| IN5 | **The refresh button is always the same icon button in the same place.** Only its tooltip changes ("Refresh list", "Re-read config", "Reload custom widgets", "Measure again"). |
| IN6 | **Deleting follows SC4.** If the item can be fully restored, delete it and offer Undo (removing your own LSP server from lsp.json). Otherwise confirm in a modal (deleting an Ollama model, which would need a full re-download; storage cleanups). |

## Per tab

### Ollama
- **The service becomes a settings row:** "Ollama", with a Running/Stopped badge and Re-check. "Server URL" is its own row. The banner card goes away, and when Ollama isn't installed the install actions go on that row.
- **Installed models** is an inventory with an **add row**: an input reading "Pull a model…", a Pull button, and "Browse ↗". A model being pulled shows **straight away as a row** with a `UProgress` bar, a "4.1 / 6.7 GB · 61%" label and Stop, and becomes a normal row when it finishes. The separate Install card goes away.
- **Rows:** a box icon (a `busy` dot while pulling), the name in mono, then size and date. Controls are the default star and `⋯` (Update, Delete with confirmation).
- The per-feature model overrides are left alone here; they belong to the override-row pass.

### MCP servers (Bridge tab)
- **Grouped by scope:** "This project", then "Your account". Rows show a transport icon, the name, a client badge, a "Disabled" badge when the client has turned the server off, and the transport on the right in mono. **Read-only: no `⋯`.**
- **Expanding a row** shows a read-only details list: URL or command (with a copy button), environment variable names as chips, and the file it's defined in.
- **Config-read warnings** move into the notices slot as an `UAlert`. The "configured, not connected" footer becomes the description.
- **Empty:** `UEmpty` with a "Copy `claude mcp add`" action.

### Widgets
- **Groups:** Built-in, Custom, then Skipped (collapsible). The coloured group headers go away.
- **Rows:** icon, name, "by X · Status/Interactive", and a switch. Custom widgets also get `⋯` with View source and Show in folder. A widget that failed to load gets a "Failed to load" badge and expands to show the error in an alert. Skipped folders get a "Skipped" badge and expand to show the reason.
- **Toolbar:** "Open folder" (new, which needs a main-process API) and reload.
- **The `filter` prop now works,** through the shared filter. Today it is accepted and ignored.

### Storage
- **Header:** "Kleron uses 2.3 GB", the root path, and a **stacked usage bar**. Each segment has a tooltip with its category and size. Each row's colour swatch acts as the legend.
- **Rows:** swatch, label and description, then the size with "N MB to free" underneath, then the single action button (Clear cache, Delete orphaned…), which is disabled when there's nothing to free. Actions keep their confirmation modal and the toast with the amount freed.
- **Chat history expands** into a list of chats in the same row style: the name, an Orphaned or Open badge, the size and space to free, and `⋯` (Compact, What's inside). The `UTable` holding `UCollapsible` rows goes away. "What's inside" opens the part breakdown (a popover in the real build).
- **Speech models** expand in the same way, with the "Used by Voice" badge. This isn't in the mock.
- **Swatch colours:** chat `primary`, speech `info`, cache `success`, delegate `secondary`, logs `error`, backups, settings and other in neutral greys. **Don't reuse amber twice**, because `warning` reads as `primary`.
- No count badge (`counted: false`), since categories aren't a collection.

### Language servers
- **Toolbar:** "Add server", then `⋯` (Open global lsp.json, Open project lsp.json). Config errors go in the notices slot as a `UAlert` with "Open file".
- **Groups:** Installed, then Not installed (collapsible). The list is filterable by id and language.
- **Rows:** a dot (running → `ok`, starting → `busy`, idle → `idle`, not installed → `attention`, disabled → `off`), the id, a source badge (Built-in, Catalog, Your lsp.json, Project lsp.json), and the languages. Controls are the run switch (absent when not installed) and `⋯` (Copy install command, Remove for your own servers, with Undo).
- **Built-in and catalog rows expand read-only:** the command, or "not found on PATH", the install command with a copy button, notes, and how to override it.
- **Your own servers expand into an editor with Save and Cancel** (`LspEditor.vue`). The draft is checked as a whole, because lsp.json is validated as a whole. Arguments, extensions, language ids and root markers become `UInputTags` instead of comma-separated text. Validation errors show in an alert inside the panel. Save stays disabled until something changes. **This is the one exception to instant save**, and it is allowed for file-backed entries that are validated as a whole.
- **"Add server" adds a draft row** expanded in edit mode. Cancel removes the draft. **The Add modal goes away.**

## RS0 correction (found while building this)

`UAlert` gets the settings-row layout too, which is how the notices alerts broke in the first render. The `:first-child` fix in RS0 isn't enough on its own: `UAlert` also carries `data-orientation`, and when it has no icon its wrapper is also the first child. **The fix that works, checked in the mock:**

```css
[data-slot='root']:has(> [data-slot='wrapper']:first-child > [data-slot='labelWrapper'])
```

Only `UFormField` puts a `labelWrapper` inside its first-child wrapper. `scripts/mocks/settings-inventories/FixedSettingsSection.vue` is `SettingsSection.vue` with every row selector rewritten to that form. In the mock, alerts, switches, tags and form rows all render correctly with it. Lift it into the real component as RS0.

## Before this ships

- **`InventoryList` and `ExpandList` merge into one component** before either tab is moved to it.
- **New main-process work:** an "Open widgets folder" API; Ollama pull progress already exists (`OllamaPullProgress`), so the pull row only needs a `UProgress` bound to it; LSP edit and remove need `lspUpdateUserServer` and `lspRemoveUserServer` alongside today's `lspAddUserServer` (remove must also support Undo).
- **Search:** a key match inside an inventory should run the shared filter, or open the matching row.
- **`installedError` from `useOllamaModels`** is never shown today. It goes to the list's error alert (IN4).

## Settled at lock

- **MCP stays read-only.** No `⋯`; the expanded panel (with copy on the command or URL) is everything.
- **Dots only where there is real run-time status** (IN3): LSP servers, and Ollama models while pulling. MCP leads with a transport icon (globe for http/sse, terminal for stdio), with a "Disabled" badge when the client has turned the server off. Steady Ollama models lead with a box icon.
