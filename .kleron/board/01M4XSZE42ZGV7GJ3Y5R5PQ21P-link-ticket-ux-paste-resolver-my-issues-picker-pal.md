---
taskId: 01M4XSZE42ZGV7GJ3Y5R5PQ21P
title: 'Link ticket UX: paste resolver, "My issues" picker, palette + slash command'
status: backlog
priority: high
labels:
  - kanban
  - pm-linking
  - ux
  - 0.27.0
workstream: WS30
workstreamId: WS30-14
dependsOn:
  - 01M4XSXG1QW5B528Z7XW836WWY
  - 01M4XSYC0157149BTPXD2N75TZ
  - 01M4XSZ4VWXRKRKCA4B6CVHVZX
effort: high
order: 169
created: '2026-10-14T18:14:45.632Z'
updated: '2026-10-14T18:14:45.632Z'
---
**Goal:** Bind a ticket to a new workstream in a couple of clicks. Spec: [[spec-kanban-upgrades]] decisions D6, D12, §8 flow 2.

### Scope
- **Link ticket** action in the restructured Manage Workstreams list (from the list → detail card):
  - **Paste tab:** a URL/key input that resolves live via `PmService.resolve` (debounced) and previews the title, status badge and provider.
  - **My issues tab:** a `UCommandPalette`-style picker over `listAssigned` for every connected provider (grouped by provider, scoped by the project defaults), with search.
  - Confirm step: tag (pre-filled from the key, **editable**), name (pre-filled with the ticket title), color (auto, editable). Create → a bound workstream.
- Bound rows in the list show a provider icon + key badge + status category badge. The detail read view shows the ticket snapshot (title, status, rendered body, open in browser).
- Unbind / rebind in the detail Edit mode.
- **Command palette:** `kanban:link-ticket` ("Link Ticket to Workstream") with a shortcut binding slot (standing policy).
- **Chat slash command** `/link <url-or-key>` → same flow, with confirmation in a toast or modal.
- Errors go through `notifyError` (unresolvable input → message suggesting link-only; auth → Open settings).

### Verify
- Paste a GitHub, Linear, Jira and arbitrary URL: each resolves to the right provider (arbitrary → link-only).
- The picker lists assigned issues; picking one creates a bound workstream with an editable tag.
- The palette command and slash command both work.
- `npm run lint && npm run typecheck`

### Lifecycle
0.27.0. Push → in-review.
