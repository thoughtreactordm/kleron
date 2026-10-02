---
taskId: 01M3VYTQZVQD95J9J2B5E3S5Q0
title: Prose navigator rail
status: in-review
priority: high
labels:
  - renderer
  - prose
  - nuxt-ui
workstream: WS27
workstreamId: WS27-5
dependsOn:
  - 01M3VYSSD2F8TN8CTDABGCVAJQ
  - 01M3VYSZR9C8DAJVX2JFS0YVGS
effort: high
order: 0
created: '2026-10-01T14:45:24.088Z'
updated: '2026-10-01T17:51:26.443Z'
---
**Agent:** _tbd_ (effort: high) · The left rail: pinned folder trees plus the Recent, Favorites and Loose sections. Spec: [[spec-prose-panel]] (D8, D10, D11, Layout).

**Goal:** A resizable, collapsible `USidebar` + `UTree` navigator that shows disk-backed pinned folders (markdown files and subfolders only), ordered per `prose.json`, and opens docs into Prose tabs.

### Scope
- Sections: **Recent** (local), **Favorites**, **Pinned** (one `UTree` per pin, multi-root aware via `{ rootId, relPath }`), **Loose** (open tabs outside any pin). Collapsed state per section persists.
- Pin folders from: the navigator ("Pin folder…" picker scoped to workspace roots), and the Explorer folder context menu ("Pin to Prose"). Unpin, rename the pin label, and star/unstar docs via `UContextMenu`.
- Tree data: lazy folder listing through existing fs IPC; `.md` / `.mdx` files only (non-markdown files hidden). Ordered per D12. Refresh on fs-watch events for pinned roots (reuse existing watcher plumbing).
- Active doc highlighting synced with the active tab.
- An empty state with a "Pin a folder" CTA (`UEmpty`).
- Rail width and collapse persist per panel instance; a toggle in the toolbar and a palette command.

### Acceptance
- Pinning a folder in another workspace root (e.g. kleron-site) works and survives a restart.
- Files created or deleted on disk appear or disappear without a manual refresh.
