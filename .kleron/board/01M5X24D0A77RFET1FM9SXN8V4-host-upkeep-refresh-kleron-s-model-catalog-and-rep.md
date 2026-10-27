---
taskId: 01M5X24D0A77RFET1FM9SXN8V4
title: 'Host upkeep: refresh Kleron''s model catalog and report changes in the brief'
status: in-progress
priority: low
labels:
  - familiar
  - models
workstream: WS31
workstreamId: WS31-22
dependsOn:
  - 01M5X23BX7YXXK8MEPTV8RDTBF
effort: medium
order: 5
created: '2026-10-26T21:33:44.328Z'
updated: '2026-10-27T02:26:48.631Z'
---
**Goal:** Keep Kleron's own model catalog fresh, and tell you when a model you depend on changes. Spec: [[spec-familiar]] §12 P2 ("model catalog refresh"), D9.

**Decided 2026-10-26:** this refreshes Kleron's own catalog. It is a host-level job, not a per-project template.

### Scope
- **Schedule:** a host-level scheduler source (WS31-18), weekly. New setting `familiar.catalogRefresh.enabled` (default `true`), `tier: 'ungated' // sub-setting of familiar.enabled`, wired into `SettingsFamiliar.vue`. Catch-up follows Q2.
- **Refresh, deterministically, with no agent run:**
  - Use the catalogs Kleron already fetches, through their existing paths: OpenRouter (`src/shared/openrouter.ts`), Vercel AI Gateway (`src/shared/vercelGateway.ts`), Ollama (`ollamaRegistry.ts`), Kiro (`kiroCatalog.ts`), and the router's catalog enrichment (`services/delegate/roster.ts`).
  - Find the real refresh entry points. Don't add parallel fetchers.
- **Diff against the last snapshot** (kept in `familiar.db`): new models, retired models, price changes and context-window changes.
- **Static gaps:** flag models a live provider lists that `src/shared/modelCapabilities.ts` lacks. Skip CLI brands that can't be queried.
- **Output:**
  - A brief contributor section (WS31-19).
  - A `report` notice when a model used by a routing profile, a mandate or a card's preferred agent disappears, or its price moves by 20% or more.
- **Never edits settings, routing profiles or mandates.** `config` is `never`. The fix stays yours.

### Verify
- Diff unit tests on two recorded snapshots: added, removed, repriced and context changes.
- A retired model referenced by a routing profile raises the notice.
- Running it twice with no upstream change adds nothing to the brief.
- `npm run lint && npm run typecheck`.

### Lifecycle / sign-off
PR into the P2 release's integration branch. Push, then In Review.
