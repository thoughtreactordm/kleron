---
taskId: 01M8HYWMPC9RA8WE7GYK3HE44J
title: 'Storage page: show what Kleron uses on disk and clear caches'
status: in-progress
priority: high
labels:
  - storage
  - settings
  - perf
workstream: WS20
workstreamId: WS20-13
order: 0
created: '2026-11-28T20:52:31.050Z'
updated: '2026-11-28T20:53:00.488Z'
---
## Problem

Kleron's userData folder (`~/.config/Kleron` on Linux) grows without the user seeing it, and nothing in the app lets them reclaim it. These are hidden killers for anyone on a small disk. Measured on a dev machine on 2026-11-28:

| Item | Size | What it is |
|---|---|---|
| Chromium cache (`Cache`, `Code Cache`, `GPUCache`, `GPUPersistentCache`, `DawnGraphiteCache`, `DawnWebGPUCache`) | ~1.65 GB | Electron HTTP and code cache, probably mostly from Preview browsing |
| `speech/whisper-models` | 466 MB | Whisper models, downloaded on demand |
| `cursor-delegate` | 361 MB | Leftover Cursor CLI `store.db` files, never cleaned up |
| `chat/` | 153 MB | 24 per-space `chat.db` folders; several probably belong to removed projects |
| `familiar/` | 17 MB | 16 MB is a stale `familiar.db.ws31-90.bak` |
| `logs` | 12 MB | |
| Settings and config | ~50 KB | `settings.json`, `kleron-config.json`, `open-projects.json`, `mcp/`, `preview-configs/` |

WS20-12 caps new diff cards, but it can't stop the other items above from growing.

## Proposed fix

1. **`storage:usage` IPC (main):** measure each category above when the page opens, never in the background. Count `-wal`/`-shm` files with their database.
2. **Chat history per space:** chat DBs live at `chat/<hashProjectPath(path)>/chat.db` (`src/main/services/ChatDatabase.ts`). The hash is one-way, so hash each known space's project path to name its folder. A folder that matches no space is **orphaned** (removed project).
3. **Per-space detail:**
   - Database file size.
   - Stored size of `message_parts` by part type (diff cards, tool results, images, …), so oversized parts are visible.
   - Reclaimable space (`freelist_count × page_size`).
4. **Actions, each with a confirm step and the size it frees:**
   - **Clear cache:** `session.defaultSession.clearCache()` plus the code and GPU caches. Also cover the Preview panel's session if it uses its own partition.
   - **Compact:** `VACUUM` one space's chat DB. Refuse, or wait, while that space has a turn streaming.
   - **Delete orphaned history:** remove `chat/<hash>` folders that match no space.
   - **Clean delegate leftovers:** clear `cursor-delegate/` and stale delegate scratch, keeping anything a running delegate is using.
   - **Remove speech models:** they download again on next use. Show which model the current Voice setting uses.
   - **Delete old backups and logs:** `*.bak` in `familiar/`, logs past the current session.
5. **UI:** a **Storage** tab in Settings (`src/renderer/src/components/settings/`). Use a Nuxt UI `UTable` with rows by category, an expandable per-space breakdown, and a total. Each action lives on its row. Failures go through `notifyError`.
6. **Palette:** add a "Clear caches" command and an "Open Storage settings" command (standing policy: palette entries ship with the feature).

## Acceptance

- [ ] The Storage tab lists every category above with its size and a total, and names each chat DB by space, with orphaned ones marked.
- [ ] Clear cache, Compact, Delete orphaned history, Clean delegate leftovers, Remove speech models, and Delete old backups/logs each work, ask for confirmation, and report the space freed.
- [ ] No action touches data a live space or running delegate is using.
- [ ] Measuring never blocks the UI; sizes load async with a loading state.
- [ ] Unit tests for the hash-to-space mapping, orphan detection, and the category sizing.
- [ ] `npm run lint && npm run typecheck` pass.

## Notes

- Tiering: there are no new settings keys planned, so the WS24 tier rule shouldn't apply. If a toggle is added (e.g. auto-clear cache on quit), give it a `tier`.
- Possible follow-up, not in scope: automatic cleanup, such as a delegate scratch sweep on exit or a cache size limit. The Cursor delegate leak should still get its own root-cause fix. This card only lets users reclaim the space.
- macOS/Windows userData paths differ; resolve them through `app.getPath('userData')`, never a hard-coded path.
- Related: WS20-12 (diff-card caps).
