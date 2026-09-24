---
taskId: 01M37V39DG99W0QNCM5BCD84HR
title: >-
  Media panel: empty state with recent media + Explorer opens into an empty
  media panel first
status: in-review
priority: medium
labels:
  - media
  - panels
  - ux
  - bug
workstream: WS9
workstreamId: WS9-14
effort: medium
order: 4
created: '2026-09-23T19:15:21.134Z'
updated: '2026-09-23T19:50:25.677Z'
---
**Goal:** Make "New Media" (picker entry, WS9-11) produce a useful panel. Today it's a dead end: the spawned media panel has no function, its empty state tells you to open a file from the Explorer, and doing that opens the file in a *new* media tab instead of the empty one.

Media is multi-instance by design, and separate media panels spawning independently is good. That stays. The fix is (1) give the empty panel something to do and (2) let the first Explorer click fill an empty panel before spawning a fresh one.

### Root cause (investigated)
- **Empty spawn:** the picker's "New Media" goes through the generic `layout.addInstancePanel('media')` (`src/renderer/src/stores/layout.ts`). That creates `media-N` with only `{ instanceId }` params and no `path`, so `MediaPanel.vue` renders the "No media open" `PanelEmpty` with no action (`MediaPanel.vue` ~L203–212).
- **Explorer skips it:** `useFileOpen` → `useMediaPanel().openMedia()` (`src/renderer/src/composables/useMediaPanel.ts`) only reuses a tab already showing the *same* file. Otherwise it always calls `api.addPanel` for a new `nextInstanceId()` at `resolvePosition(api, 'right')`. It never looks for an unbound media panel, since an unbound panel has no entry in the module `entries` map.
- **No media recents exist:** the Editor's empty state (`src/renderer/src/components/code/EditorEmptyState.vue`) builds "Recently opened" (per-project localStorage recents in `stores/code.ts`) plus "Recently modified" (`window.api.fsRecentFiles`), and deliberately filters media *out* (`isCodeFile` → `isMediaPath`). Media has no equivalent history.

### Scope
1. **Empty state with recents**, matching the house pattern (`EditorEmptyState`, `WikiEmptyState`, `ArtifactEmptyState`; `PanelEmpty` + `#action` groups, `timeAgo`, `fileIcon`):
   - "Recently opened": a per-project media recents list, recorded in `openMedia` / `loadInto`. Reuse the `stores/code.ts` localStorage-recents shape rather than inventing a new one. If it fits, extract a small shared helper instead of copying it (Golden Rule 1).
   - "Recently modified": `window.api.fsRecentFiles(root)` filtered to `isMediaPath` (the inverse of the editor's filter).
   - Clicking a row loads the file **into this instance**. Add something like `openMediaIn(instanceId, path)` that calls `loadInto`, then updates the panel `title` (`mediaTabLabel`) and `params.path` so layout restore works. Drop rows that fail to load, the same way the editor calls `forgetRecent`.
2. **Explorer fills an empty panel first:** in `openMedia`, after the same-file reuse check, look for a docked `media-*` panel with no `entries` entry and no `params.path`. Load into it and activate it, so no new tab is spawned. Prefer the active or most recently active empty one if there are several. Only spawn a fresh `media-N` when no empty panel exists.
3. **Reconcile the two spawn paths:** `addInstancePanel` numbers from `media-2` with `{ instanceId }` params, while `useMediaPanel.nextInstanceId()` numbers from `media-1` with `{ path }`. MediaPanel keys off `api.id`, so this works today. Check that both paths agree on params, and that an empty panel restored from layout (no `path`) still shows the new empty state.

4. **Drop a file onto the panel:** dragging a file row from the Explorer (or Git changes; both carry a file context card with `metadata.filePath`) onto any media panel loads it into that instance. Non-media drops get a warning toast. A file already open elsewhere focuses that tab.

### Out of scope
- Rich media controls (WS9-8).
- OS (desktop) file drops. Electron 39 dropped `File.path`, so this needs a `webUtils.getPathForFile` preload bridge.

### Verify
- Picker → "New Media": the empty state lists recent media, and clicking one loads it in that same tab and retitles it.
- With an empty media panel open, clicking an image in the Explorer loads it into the empty panel. A second media click spawns a new tab. Clicking an already-open file focuses its tab.
- Reload the app: filled panels restore their file, and empty ones show the recents.
- `npm run lint && npm run typecheck` green.
