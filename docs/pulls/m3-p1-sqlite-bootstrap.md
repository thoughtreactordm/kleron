# Bootstrap better-sqlite3 with native module config and migration infrastructure

**Branch:** `m3/p1-sqlite-bootstrap`
**Card:** https://app.notion.com/p/352735a359b281cd81e4d9f9325ea9c9
**Phase:** P1: SQLite Persistence

## Summary

Adds SQLite persistence infrastructure to the Electron main process — installs better-sqlite3 with native module config, builds a migration runner that inlines SQL at build time via `import.meta.glob`, ships the initial M3 schema, and wires database lifecycle into app startup/shutdown.

- **Native module setup** — Added `better-sqlite3` + types as dependencies, externalized from Vite bundling in `electron.vite.config.ts`, and added `asarUnpack` entry in `electron-builder.yml` for production builds.
- **Migration runner** — Created `MigrationRunner.ts` that uses `import.meta.glob('./sql/*.sql', { query: '?raw', eager: true })` to inline SQL files at build time. Tracks applied migrations in a `_migrations` table; runs each new migration in a transaction. Idempotent on re-launch.
- **Initial schema (001_init.sql)** — `conversations`, `messages`, and `message_parts` tables with foreign keys, plus an FTS5 virtual table on `messages.content` with insert/update/delete triggers for full-text search.
- **ChatDatabase service** — Opens a project-scoped database at `<userData>/chat/<sha256(projectPath)[0:16]>/chat.db` with WAL journal mode and foreign keys enabled. Caches open connections per project path.
- **Lifecycle wiring** — `closeChatDatabase` called on project-path change; `closeAllChatDatabases` called on app quit via `will-quit` handler in `index.ts`.

## Files Changed

- `package.json` — Added `better-sqlite3` (runtime) and `@types/better-sqlite3` (dev)
- `package-lock.json` — Lock file updated for new dependencies
- `electron.vite.config.ts` — Externalized `better-sqlite3` alongside `node-pty`
- `electron-builder.yml` — Added `asarUnpack` entry for `better-sqlite3` native binaries
- `src/main/services/migrations/MigrationRunner.ts` — New migration runner with `import.meta.glob` SQL inlining
- `src/main/services/migrations/sql/001_init.sql` — Initial schema: conversations, messages, message_parts, FTS5
- `src/main/services/ChatDatabase.ts` — New database service with project-scoped paths, WAL mode, connection caching
- `src/main/index.ts` — Lifecycle hooks for closing databases on project switch and app quit

## Test Plan

- [ ] Run `npm install` — `better-sqlite3` installs cleanly without native module errors
- [ ] Launch the Electron app — app starts without crashes or better-sqlite3 load errors
- [ ] Trigger database creation (open a project) — verify `chat.db` appears at `<userData>/chat/<hash>/chat.db`
- [ ] Inspect the database with a SQLite client — confirm `conversations`, `messages`, `message_parts`, `_migrations`, and `messages_fts` tables exist
- [ ] Quit and re-launch the app — confirm `_migrations` table shows `001_init.sql` was already applied and no duplicate schema creation occurs
- [ ] Run `npm run build` — production build succeeds with SQL inlined in the main process bundle
