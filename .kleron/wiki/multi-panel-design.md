---
title: Multi-Panel Design
created: '2026-06-18T00:58:05.457Z'
updated: '2026-06-18T00:58:05.457Z'
---
# Multi-Panel Design — Generalize Terminal Multi-Instance

**Spike card:** WS6-1 · Status: In Progress
**Goal:** Design how to generalize Terminal's multi-instance pattern to Chat, Editor, and Wiki.

---

## Current State

Terminal is the only panel type that supports multiple Dockview instances. The machinery is bespoke:

- **ID generation**: counter suffix (`terminal-2`, `terminal-3`, …) via `addTerminalGroupPanel()` in `layout.ts:384-425`
- **Params**: `{ groupId: id }` passed through Dockview's `addPanel()`, received as `props.params?.params?.groupId` in `TerminalPanel.vue:31-33`
- **Store scoping**: `useTerminalStore().groups` is a `Map<string, TerminalGroup>` keyed by panel ID
- **Cleanup**: watcher on pane count → auto-close non-primary panels when emptied (`TerminalPanel.vue:44-51`); `removeGroup()` kills PTYs
- **Metadata lookup**: `id.replace(/-\d+$/, '')` strips suffix to find base `PANEL_METADATA` entry (`layout.ts` `resolvePosition`)

Chat, Editor, and Wiki are effectively singletons. Editor and Wiki each host their own internal tab systems (UTabs / WikiTabBar) inside a single Dockview panel, with state in a single store instance (`codeStore`, `wikiStore`).

---

## Q1 — Panel Parameterization Shape

**Problem:** Dockview wraps our custom params, producing double-nesting: `props.params.params.groupId`. We need a consistent shape that won't collide with Dockview's injected keys (`api`, `containerApi`).

**Decision: Keep the current nesting, standardize the key name.**

Dockview's wrapping is unavoidable — what we pass as `params` in `addPanel()` lands at `props.params.params` in the component. Rather than fighting this, we standardize:

```typescript
// What we pass to Dockview:
api.addPanel({
  id: 'chat-2',
  component: 'chatPanel',
  params: { instanceId: 'chat-2', conversationId: 'abc-123' },
  ...
})

// What the component reads:
const instanceId = computed(() =>
  props.params?.params?.instanceId
  ?? props.params?.api?.id
  ?? BASE_PANEL_ID
)
```

**Convention:**
- `instanceId` (string) — always present, equals the full Dockview panel ID (e.g., `chat-2`). Universal across all multi-instance panel types.
- Panel-specific keys alongside it (e.g., `conversationId` for Chat). No wrapper object — flat alongside `instanceId`.
- Terminal's existing `groupId` is aliased to `instanceId` during migration (or kept as-is if we want to avoid churn — the terminal pattern already works).

**Persistence:** Dockview's `toJSON()` serializes params natively. On `fromJSON()` restore, each component picks up its `instanceId` and reconnects to the right store slice. No extra serialization needed.

---

## Q2 — Chat Lock-Off Semantics

**Problem:** Chat is currently locked: `group.header.hidden = true` hides the tab bar, `onWillShowOverlay` blocks tab-stacking, and ejection logic prevents foreign panels from landing in chat's group. How should multi-instance Chat work?

**Decision: Spawn separate panels, not tabs within the chat group.**

The lock protects Chat's center-column real estate — it shouldn't be diluted by other panel types stacking in. Multi-instance Chat means additional *panels*, each docked wherever the user wants (right column, bottom, popped out).

**Primary vs. spawned instances:**

| Aspect | Primary (`id: 'chat'`) | Spawned (`id: 'chat-2'`, …) |
|--------|----------------------|---------------------------|
| Lock | Locked (header hidden, no stacking) | Normal Dockview panel (header visible, stackable) |
| Sidebar | Full conversation sidebar | No sidebar — single-conversation focus |
| Closeable | No (`closeable: false`) | Yes |
| Conversation binding | Switches via sidebar / `currentConversationId` | Bound to one `conversationId` at creation |
| Auto-close | Never | When its conversation is deleted (optional) |

**Spawn triggers:**
- "Open in new panel" action on a conversation in the sidebar
- "New Chat Panel" in PanelActions dropdown (opens with a fresh conversation)
- Drag-to-split from the sidebar (stretch goal)

**Conversation focus decoupling:** Currently `currentConversationId` is a single global ref that the primary ChatPanel renders. With spawned instances, each instance reads its own `conversationId` from params and renders that conversation's state from the existing `convStates` map. The primary panel continues using `currentConversationId` for its sidebar-driven switching. No new store architecture needed — `convStates` already keys everything by conversation ID.

---

## Q3 — Chat Tab Naming

**Problem:** What drives the Dockview tab title for spawned Chat instances?

**Decision: Conversation title, live-synced.**

- **Initial title:** Conversation title at spawn time (from `conversations.value.find(c => c.id === convId)?.title`), falling back to `'New Chat'`.
- **Auto-title update:** When `maybeAutoTitle()` fires (after first user+agent exchange), update the Dockview panel title via `panel.setTitle(newTitle)`. This requires a `watch` on the conversation title in the spawned ChatPanel instance.
- **Manual rename:** `renameConversation()` already sets `title` + `titleManuallySet`. The watcher picks this up and calls `panel.setTitle()`.
- **Format:** Raw conversation title, no prefix. The panel's icon (`i-lucide-message-square`) already identifies it as a Chat panel. If the user has multiple Chat panels, the tab titles differentiate them by conversation content.

**Implementation detail:** Each spawned ChatPanel instance watches its conversation title:

```typescript
const convTitle = computed(() =>
  chatStore.conversations.find(c => c.id === conversationId.value)?.title ?? 'Chat'
)
watch(convTitle, (title) => {
  props.params?.api?.setTitle?.(title)
})
```

---

## Q4 — Editor Multi-Instance Store Model

**Problem:** `codeStore` is a monolithic Pinia store holding a flat `tabs` array and `activeTabId`. How should it work with multiple EditorPanel instances?

**Decision: Instance-keyed map, mirroring the Terminal store pattern.**

Refactor `codeStore` from:
```typescript
const tabs = ref<CodeTab[]>([])
const activeTabId = ref<string | null>(null)
```

To:
```typescript
interface EditorInstance {
  tabs: CodeTab[]
  diffTabs: DiffTab[]
  activeTabId: string | null
}
const instances = reactive(new Map<string, EditorInstance>())
const PRIMARY_EDITOR_ID = 'editor'

function getInstance(instanceId: string): EditorInstance {
  if (!instances.has(instanceId)) {
    instances.set(instanceId, { tabs: [], diffTabs: [], activeTabId: null })
  }
  return instances.get(instanceId)!
}
```

**Behavior:**
- Primary editor (`id: 'editor'`) uses instance key `'editor'` — backward-compatible with existing code that doesn't pass an instance ID.
- Spawned editors (`'editor-2'`, …) each get their own tab list.
- `openFile(path, opts?)` gains an optional `instanceId` parameter. Default: primary. If a file is already open in *any* instance, focus that instance+tab rather than opening a duplicate (unless force-specified).
- Tab drag between editor instances = remove from source instance, add to target. The Monaco editor state (model, scroll position) lives on the Monaco model registry (global), not in our tab object, so it survives the move.

**Why not per-panel Vue-local state:** We need cross-panel operations (find file across all editors, move tab between editors) and persistence (layout restore needs to rebuild tab lists). A global store with instance keying gives us both.

**Migration:** The existing flat accessors (`codeStore.tabs`, `codeStore.activeTabId`) become sugar over `getInstance(PRIMARY_EDITOR_ID)` — existing call sites don't break.

---

## Q5 — Wiki Multi-Instance Store Model

**Decision: Same pattern as Editor — instance-keyed map.**

```typescript
interface WikiInstance {
  tabs: WikiTab[]
  activeTabId: string | null
}
const instances = reactive(new Map<string, WikiInstance>())
```

**Behavior mirrors Editor:**
- Primary wiki (`id: 'wiki'`) uses key `'wiki'`
- Spawned instances get their own tab lists
- Opening a wiki doc checks all instances first to avoid duplicates
- Tab drag between wiki instances moves the tab entry

**Wiki-specific consideration:** Wiki tabs hold edit state (dirty content, cursor position). Unlike Editor where Monaco models are global, wiki edit state is local to the tab object. Moving a tab between instances preserves the `WikiTab` object directly — no state loss.

---

## Q6 — Pop-Out Integration

**Problem:** Pop-out tears down the panel from main Dockview and recreates it in a child BrowserWindow. How do parameterized instances survive this?

**Current pop-out flow:**
1. `popOutPanel(panelId, bounds)` — removes panel from Dockview, calls `window.api.popoutCreate(panelId, bounds)` via IPC
2. Child window loads the same renderer entry, mounts just the one panel component
3. `dockBackPanel(panelId)` — closes child window, re-adds panel to main Dockview

**What needs to change:**

The `panelId` already carries the instance suffix (`editor-2`), so routing works. The gap is **params** — currently `popoutCreate` only receives the panel ID, not the custom params (`instanceId`, `conversationId`, etc.).

**Fix:** Extend the pop-out IPC to carry params:

```typescript
// Before pop-out, capture params from the live panel:
const panel = api.getPanel(panelId)
const params = panel?.params  // Dockview stores our custom params here

await window.api.popoutCreate(panelId, bounds, params)
```

The child window passes params back to the component on mount. On dock-back, `addPanel()` re-supplies the same params.

**Store state:** Since stores are global Pinia singletons, the instance's tab/conversation state survives in the store across pop-out/dock-back — the store key (`instanceId`) is stable. The child window creates its own Pinia instance, but for a popped-out panel this is fine: the component reads from IPC-synced state, not the main window's store. (This is already how popped-out terminals work.)

---

## Generalized Infrastructure Design

### PanelMeta Extension

Add `multiInstance` flag to `PanelMeta`:

```typescript
export interface PanelMeta {
  id: string
  title: string
  icon: string
  defaultSlot: PanelSlot
  singleton?: boolean      // keep for backward compat (chat is both non-closeable AND multi-instance)
  closeable?: boolean
  multiInstance?: boolean   // NEW — enables "New X Panel" action + addInstancePanel()
  minWidth?: number
  minHeight?: number
}
```

Panels opting in:
- `terminal: { multiInstance: true }` (already works, gets unified)
- `chat: { singleton: true, multiInstance: true }` — primary can't be closed, but spawning is allowed
- `editor: { multiInstance: true }`
- `wiki: { multiInstance: true }`

### Generic `addInstancePanel()`

Replace `addTerminalGroupPanel()` with a generic function:

```typescript
function addInstancePanel(
  baseId: string,
  opts?: {
    referenceId?: string
    referenceGroup?: DockviewGroupPanel
    direction?: Direction
    extraParams?: Record<string, unknown>  // panel-type-specific (conversationId, etc.)
    title?: string                          // override default title
  }
): string {
  const api = dockviewApi.value
  if (!api) return ''

  const meta = PANEL_METADATA[baseId]
  if (!meta?.multiInstance) return ''

  // Generate next available suffixed ID
  let n = 2
  while (api.getPanel(`${baseId}-${n}`)) n++
  const id = `${baseId}-${n}`

  const position = resolveInstancePosition(api, opts)

  api.addPanel({
    id,
    component: `${baseId}Panel`,
    title: opts?.title ?? meta.title,
    tabComponent: 'panelTab',
    params: { instanceId: id, ...opts?.extraParams },
    position
  })

  applyPanelConstraints(api, id)
  return id
}
```

**Per-type initialization hooks** (called after panel creation):
- Terminal: `terminalStore.openTab({ cwd, groupId: id })`
- Chat: `chatStore.ensureConvState(conversationId)` (already exists)
- Editor/Wiki: no-op (starts with empty tab list; or opens a specific file if `extraParams.filePath` is set)

### PanelActions Generalization

Replace the hardcoded "New Terminal Panel" item with a dynamic list:

```typescript
const multiInstancePanels = computed(() =>
  Object.values(PANEL_METADATA).filter(m => m.multiInstance)
)

// In menu items:
groups.push(
  multiInstancePanels.value.map(meta => ({
    label: `New ${meta.title} Panel`,
    icon: meta.icon,
    onSelect: () => layoutStore.addInstancePanel(meta.id, {
      referenceId: props.params.activePanel?.id
    })
  }))
)
```

### Cleanup on Close

Generalize the `onDidRemovePanel` handler in `PanelHost.vue` / layout store:

```typescript
api.onDidRemovePanel((event) => {
  const baseId = event.id.replace(/-\d+$/, '')
  const isPrimary = event.id === baseId

  switch (baseId) {
    case 'terminal':
      if (!isPrimary) terminalStore.removeGroup(event.id)
      break
    case 'editor':
      if (!isPrimary) codeStore.removeInstance(event.id)
      break
    case 'wiki':
      if (!isPrimary) wikiStore.removeInstance(event.id)
      break
    case 'chat':
      // Spawned chat panels: unbind but don't delete the conversation
      break
  }
})
```

---

## Follow-On Cards

### 1. Infra: Generalize panel instance machinery
**Scope:** Extract terminal's bespoke pattern into generic `addInstancePanel()`. Add `multiInstance` to `PanelMeta`. Generalize PanelActions to show "New X Panel" for all multi-instance types. Generalize cleanup handler. No per-type store changes yet.
**Files:** `shared/panels.ts`, `stores/layout.ts`, `components/layout/PanelActions.vue`, `components/layout/PanelHost.vue`
**Effort:** medium

### 2. Chat multi-instance
**Scope:** Enable spawning chat panels bound to a single conversation. Primary chat keeps its lock + sidebar. Spawned instances: no sidebar, bound `conversationId` in params, title synced from conversation. "Open in new panel" action in sidebar.
**Files:** `components/panels/ChatPanel.vue`, `stores/chat.ts`, `stores/layout.ts`
**Depends on:** Card 1 (infra)
**Effort:** high

### 3. Editor multi-instance
**Scope:** Refactor `codeStore` to instance-keyed `Map<string, EditorInstance>`. EditorPanel reads `instanceId` from params. Cross-instance file dedup. Tab drag between instances. Backward-compatible sugar for primary instance.
**Files:** `stores/code.ts`, `components/panels/EditorPanel.vue`, `components/editor/CodeTab.vue`
**Depends on:** Card 1 (infra)
**Effort:** high

### 4. Wiki multi-instance
**Scope:** Refactor `wikiStore` to instance-keyed map. WikiPanel reads `instanceId`. Cross-instance doc dedup. Backward-compatible sugar.
**Files:** `stores/wiki.ts`, `components/panels/wiki/WikiPanel.vue`
**Depends on:** Card 1 (infra)
**Effort:** medium

### 5. Pop-out params passthrough
**Scope:** Extend pop-out IPC to carry panel params alongside panel ID. Ensure dock-back restores params. Test with parameterized terminal, chat, editor instances.
**Files:** `main/ipc/popout.ts`, `stores/layout.ts`
**Depends on:** Card 1 (infra)
**Effort:** low

### 6. Chat-lock tests
**Scope:** Integration tests for chat lock behavior: primary stays locked, spawned instances are normal, foreign panels still ejected from primary group, edge splits still allowed.
**Effort:** low
**Depends on:** Card 2 (chat multi-instance)

---

## Parallelization Notes

Cards 2, 3, 4, and 5 are independent of each other (different stores, different panel components) — they can run in parallel after Card 1 lands. Card 6 depends on Card 2.

```
Card 1 (infra)
  ├── Card 2 (chat) ──→ Card 6 (chat-lock tests)
  ├── Card 3 (editor)
  ├── Card 4 (wiki)
  └── Card 5 (pop-out params)
```

File overlap check for parallel execution:
- **`stores/layout.ts`**: Cards 2-5 all call `addInstancePanel()` but don't modify it (Card 1 defines it). Safe.
- **`shared/panels.ts`**: Only Card 1 modifies metadata. Safe.
- **`PanelHost.vue`**: Card 1 generalizes cleanup. Cards 2-5 might add type-specific cleanup cases — serialize if needed, or define cleanup in each store's `removeInstance()` method to avoid touching PanelHost.
- **Preload/IPC**: Only Card 5 touches this. Safe.
