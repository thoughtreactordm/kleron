# Insights Panel Upgrade — Specification

The InsightsPanel evolves from a flat event feed into a tabbed dev-tools surface with dedicated Console, Network, and Storage views. This gives preview-mode users the critical inspection tools that Chrome DevTools provides, without leaving the app.

**Goal:** Replace the "dump everything into one list" UX with purpose-built tabs, and add localStorage read/write/clear capabilities.

---

## Current State (Audit Summary)

### What works

The CDP pipeline is architecturally complete and production-ready:

```
[WebContentsView debugger]
  → PreviewSessionManager.onCdpEvent()
    → InsightsBridge (normalize + merge)
      → IPC push (builder:insights:event / event:update)
        → useInsightsFeed composable
          → insightsFeedStore (Pinia)
            → InsightsPanel.vue
```

- **Console** — `Runtime.consoleAPICalled` events captured with args, level, source URL, stack trace
- **Errors** — `Runtime.exceptionThrown` with full exception detail
- **Network** — Full request lifecycle: `requestWillBeSent` → `responseReceived` → `loadingFinished`/`loadingFailed`, merged by requestId with duration/size
- **A11y** — Types defined (`A11yDetail`, category chip, detail renderer) but no CDP producer wired — events will never appear
- **Filtering** — Category chips, severity floor select, text search, event retention cap (1000)
- **Context cards** — Events can be pinned to chat as context cards from both InsightRow and InsightDetail

### What's missing

- All four categories dump into one chronological feed — no tab separation
- No localStorage/sessionStorage inspection
- No ability to execute arbitrary JS in the preview context (the `evaluate` bridge exists but InsightsPanel doesn't use it)
- Console output is flat text — no expandable objects, no syntax highlighting
- Network tab has no request/response body viewing
- A11y category is a ghost — types exist, no data ever arrives

---

## Architecture

### Tab structure

The InsightsPanel gains a tab bar at the top (below the existing toolbar area). Three tabs ship in this upgrade:

| Tab | Source | New work |
|-----|--------|----------|
| **Console** | Existing `console` + `error` event data | New UI, console input line |
| **Network** | Existing `network` event data | New table-style UI |
| **Storage** | `Runtime.evaluate` via existing `evaluate` bridge | Entirely new |

The tab bar replaces the category chips row. Category chips were the filtering mechanism for the unified feed — with dedicated tabs, each tab owns its own category implicitly.

### Shared infrastructure

- **Toolbar** (severity filter, search, clear) remains above the tab bar and applies globally across all tabs
- **insightsFeedStore** remains the single Pinia store — tabs filter by category rather than maintaining separate stores
- **useInsightsFeed composable** unchanged — it manages CDP domain lifecycle and IPC subscriptions
- **InsightsBridge** (main process) unchanged — it already normalizes everything the Console and Network tabs need
- **Context card pinning** preserved — each tab's detail view can pin events to chat

---

## Tab 1: Console

### Feed display

Console tab shows `console` and `error` category events in a dev-tools-style log view:

- Each entry is a single row with: level icon, timestamp, formatted message
- Color coding by level: `log` (neutral), `info` (blue), `warn` (amber), `error` (red), `debug` (gray)
- Error-category events render inline with a red background stripe
- Stack traces render collapsed by default, expandable on click
- Source location (`file:line`) right-aligned, clickable (opens in EditorPanel if the file is in the project)

### Console input

A single-line input at the bottom of the Console tab:

- Executes JS in the preview context via the existing `evaluate` bridge (`window.allurbase.builder.evaluate(sessionId, { expression })`)
- Result appears as a new entry in the console feed (type: `console`, level: `log`)
- Errors from evaluation appear as `error` entries
- Up/down arrow cycles through input history (session-local, not persisted)
- Input history cap: 50 entries

### Filtering

- Severity select (already exists) filters by log level
- Search (already exists) filters by message text
- Level filter chips: quick toggles for log/info/warn/error/debug (replaces the old category chips within this tab)

---

## Tab 2: Network

### Request table

Network tab shows `network` category events in a table layout:

| Column | Content |
|--------|---------|
| Status | HTTP status code, color-coded (2xx green, 3xx blue, 4xx amber, 5xx red, failed red) |
| Method | GET, POST, etc. |
| Name | Last path segment of the URL (full URL in tooltip) |
| Type | MIME type (shortened: `application/json` → `json`) |
| Size | Human-readable bytes |
| Time | Duration in ms |

- Columns are fixed-width, not resizable (keep it simple)
- Rows are clickable — selecting a row opens the detail pane below
- Failed requests show with a red row background tint
- In-flight requests (no response yet) show a subtle loading indicator in the Status column

### Request detail

When a network event is selected, a detail pane slides up below the table (same split pattern as current InsightsPanel):

- **Headers section**: Request URL, method, status — same as current NetworkDetail rendering
- **Timing**: Duration, size
- **Error**: Failure text if the request failed

Request/response body viewing is **out of scope** for this upgrade — it would require additional CDP calls (`Network.getResponseBody`) and new IPC plumbing. Noted as a future enhancement.

### Filtering

- Search filters by URL
- Status filter: All / 2xx / 3xx / 4xx / 5xx / Failed

---

## Tab 3: Storage

### Data source

Storage tab reads and writes the preview's `localStorage` and `sessionStorage` via the existing `evaluate` bridge:

```ts
// Read all entries
evaluate(sessionId, {
  expression: `JSON.stringify(Object.entries(localStorage))`
})

// Set a value
evaluate(sessionId, {
  expression: `localStorage.setItem(${JSON.stringify(key)}, ${JSON.stringify(value)})`
})

// Remove a key
evaluate(sessionId, {
  expression: `localStorage.removeItem(${JSON.stringify(key)})`
})

// Clear all
evaluate(sessionId, {
  expression: `localStorage.clear()`
})
```

No new main-process code, IPC channels, or CDP domain subscriptions required.

### UI layout

**Sub-tabs**: `localStorage` | `sessionStorage` (toggle between the two storage types)

**Table view** — each storage entry as a row:

| Column | Content |
|--------|---------|
| Key | Storage key (monospace) |
| Value | Truncated preview of the value (monospace, max ~80 chars) |
| Size | Byte length of the value string |

- Clicking a row selects it and opens an inline editor below the table
- The inline editor shows the full value in a textarea (monospace, syntax-highlighted if valid JSON)
- Edit + save writes the value back via `evaluate` → `setItem`
- Delete button on each row removes the key via `evaluate` → `removeItem`

### Toolbar actions

- **Refresh** button — re-reads all storage entries (manual poll, not auto-updating)
- **Clear all** button — calls `localStorage.clear()` / `sessionStorage.clear()` with a confirmation dialog
- **Add entry** button — opens a key/value form to create a new entry
- Search filters by key name

### Refresh strategy

Storage is read on-demand (not pushed via CDP events):

1. Initial read when the Storage tab is first activated
2. Manual refresh via toolbar button
3. Auto-refresh after any write/delete/clear operation performed through the UI
4. Auto-refresh when the preview session navigates (listen to existing `onSessionNavigated` event)

No polling interval — storage doesn't change frequently enough to justify it, and evaluate calls have overhead.

### Error handling

- If `evaluate` fails (session disconnected, debugger detached), show an inline error banner: "Could not read storage — preview session may have ended"
- If a value can't be parsed as JSON for pretty-printing, show it as raw text
- If storage is empty, show an empty state: "No entries in localStorage" with a prompt to add one

---

## Structural Changes

### InsightsPanel.vue refactor

The current single-file InsightsPanel.vue (149 lines) becomes a shell with a tab bar:

```
InsightsPanel.vue          — tab bar + shared toolbar + tab content slot
  tabs/ConsoleTab.vue      — console feed + input line
  tabs/NetworkTab.vue      — request table + detail pane
  tabs/StorageTab.vue      — storage table + inline editor
```

Existing sub-components are redistributed:
- `InsightRow.vue` → used by ConsoleTab (console/error events only)
- `InsightDetail.vue` → split: console/error detail stays in ConsoleTab, network detail moves to NetworkTab
- `CategoryChips.vue` → removed (tabs replace category filtering)
- `StackTrace.vue` → shared, used by ConsoleTab

### insightsFeedStore changes

Minimal changes to the store:

- Add computed getters that filter by category: `consoleEvents`, `networkEvents` (convenience for tabs)
- Add `activeTab` state (persisted in the store so tab selection survives panel hide/show)
- Remove `activeCategories` set and `toggleCategory` (replaced by tab selection)
- Remove `categoryCounts` (each tab can compute its own count for the tab badge)

### New types

```ts
// Storage entry shape (renderer-only, not shared)
interface StorageEntry {
  key: string
  value: string
  size: number
}

// Console input history (renderer-only)
interface ConsoleInputState {
  history: string[]
  historyIndex: number
}
```

### New IPC

None. Storage reads/writes use the existing `evaluate` bridge. Console input uses the same `evaluate` bridge.

---

## Settings

Add to `src/shared/settings/schema.ts`:

| Key | Type | Default | Description |
|-----|------|---------|-------------|
| `insights.defaultTab` | `'console' \| 'network' \| 'storage'` | `'console'` | Which tab opens by default |
| `insights.console.showTimestamps` | `boolean` | `true` | Show timestamps on console entries |
| `insights.console.preserveLog` | `boolean` | `false` | Keep console entries across navigations |
| `insights.network.preserveLog` | `boolean` | `false` | Keep network entries across navigations |

Wire each into Settings.vue with computed getter/setter and description text.

---

## Command Palette & Shortcuts

### Commands

| Command ID | Label | Action |
|------------|-------|--------|
| `insights.showConsole` | Insights: Show Console | Open InsightsPanel + switch to Console tab |
| `insights.showNetwork` | Insights: Show Network | Open InsightsPanel + switch to Network tab |
| `insights.showStorage` | Insights: Show Storage | Open InsightsPanel + switch to Storage tab |
| `insights.clearTab` | Insights: Clear Current Tab | Clear events for the active tab |
| `insights.refreshStorage` | Insights: Refresh Storage | Re-read storage entries |

### Shortcuts

| Shortcut | Command |
|----------|---------|
| (none by default) | Users can bind via shortcuts panel |

No default shortcuts — these are low-frequency actions. Available in the command palette and bindable through the shortcuts panel.

---

## Implementation Phases

### Phase 1: Tab shell + Console tab

- Refactor InsightsPanel.vue into tab shell
- Build ConsoleTab.vue with existing console/error event rendering
- Add console input line with evaluate bridge
- Remove CategoryChips, update store
- Wire settings + commands

### Phase 2: Network tab

- Build NetworkTab.vue with table layout
- Move network detail rendering from InsightDetail into NetworkTab
- Add status filter

### Phase 3: Storage tab

- Build StorageTab.vue with evaluate-based read/write
- Add inline editor, CRUD operations, sub-tabs for localStorage/sessionStorage
- Wire auto-refresh on navigation

---

## Out of Scope

- **A11y tab** — Types exist but no CDP producer. Revisit when axe-core integration is prioritized.
- **Network request/response bodies** — Requires `Network.getResponseBody` CDP calls and new IPC. Future enhancement.
- **Cookies** — Could be added to Storage tab later via `Network.getCookies` CDP domain.
- **Performance/profiling** — Separate concern, separate panel if ever needed.
- **Persistence** — Insight events are session-scoped and cleared on project close. Persisting to SQLite is not planned.
- **WebSocket frame inspection** — Would need `Network.webSocketFrameReceived` CDP subscription. Future.
