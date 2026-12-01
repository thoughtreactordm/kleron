# Changelog

All notable changes to Kleron are documented in this file.

## [Unreleased]

### Changed

- **Workstreams per-project overrides (`.kleron/workstreams.json`):** Project overrides are now stored as a partial config containing only the fields that differ from your global Workstreams settings, and each field overrides and saves independently in Settings → Kanban. Existing full project configs are migrated automatically on load by dropping any field equal to your current global setting — note that a project value that was previously pinned to match the global value will now follow future global changes.
