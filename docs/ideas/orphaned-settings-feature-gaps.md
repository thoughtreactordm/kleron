# Feature gaps surfaced by orphaned settings (backlog)

> Captured during Pre-0.9 Hardening (June 2026). Card A2 deletes these settings keys from the schema to keep it honest; the *features* they implied are parked here so the intent isn't lost. None are committed — promote to a milestone card if/when wanted.

These were settings keys defined in `src/shared/settings/schema.ts` with **no consumer and no (or dead) UI**. Deleting the keys is correct; the underlying features may still be worth building later.

## File Explorer settings (no settings section exists today)

Dropped keys: `explorer.excludePatterns`, `explorer.sortOrder`, `explorer.compactFolders`.

- **Exclude patterns** — gitignore-style globs to hide files/folders from the explorer tree.
- **Sort order** — name / type / modified, asc/desc.
- **Compact folders** — collapse single-child folder chains (VS Code "compact folders" behavior).

Would require a new `SettingsExplorer.vue` section + wiring into `FileExplorer`/`FileTreeNode`.

## Git panel QoL settings

Dropped keys: `git.diffLayout`, `git.defaultPullMode`, `git.fetchOnOpen`, `git.autoStageOnSave`.

- **Diff layout** — inline vs side-by-side default for diff views.
- **Default pull mode** — merge vs rebase.
- **Fetch on open** — auto-fetch when a project opens.
- **Auto-stage on save** — stage a file when it's saved.

Only `git.history.*` settings are implemented today; these four extend the Git panel.

## Insights log behavior (UI already exists, never wired)

Dropped keys: `insights.console.showTimestamps`, `insights.console.preserveLog`, `insights.network.preserveLog`.

- **Show timestamps** — prefix console entries with timestamps.
- **Preserve log** — keep console/network entries across preview navigations instead of clearing.

These three are the cheapest to revive: the controls already exist in `SettingsInsights.vue` (they were deleted in A2 alongside the keys); the only missing piece is consumption in `InsightsPanel.vue` / `ConsoleTab.vue` / `NetworkTab.vue`. A small follow-up card could re-add both UI and wiring together.
