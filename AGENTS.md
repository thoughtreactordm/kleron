# AGENTS.md — Kleron Agent Instructions

This is the single source of truth for every AI agent working in this repo (Claude Code, Gemini CLI, Antigravity, Codex, Cursor). `CLAUDE.md` and `GEMINI.md` import this file and add only tool-specific notes. Do not duplicate content from here into those files — edit it here.

## Project Overview

Kleron is an Electron desktop development engine: a panel-based workspace where you work by hand, pair with an agent in chat, or hand kanban cards off, with a built-in wiki and kanban stored in the repo. It drives agent CLIs (Claude Code, Codex, Cursor) over their stream sessions, ACP agents (Kiro, Antigravity) and HTTP model providers (Ollama, OpenRouter, Vercel AI Gateway), and gives every agent workspace tools through its own MCP server.

## Stack

- **App shell**: Electron 45 via `electron-vite` 6
- **UI**: Vue 3 SPA in the renderer (not the Nuxt meta-framework), `@nuxt/ui` v4 used standalone, Tailwind CSS v4
- **Panels**: Dockview v6 (`dockview-core` + `dockview-vue`)
- **Editor**: CodeMirror 6 (tabbed, diff mode, LSP-backed IntelliSense); Shiki v4 for inline previews
- **Terminal**: xterm.js 5 + node-pty
- **State**: Pinia stores (`src/renderer/src/stores/`)
- **Language**: TypeScript throughout; ESLint + Prettier

## Project Structure

```
src/
  main/       # Electron main process (Node/Electron APIs)
  preload/    # Preload scripts (contextBridge)
  renderer/   # Vue 3 app (everything UI-related lives here)
  shared/     # Types and settings schema shared across processes
```

Panel metadata (ids, titles, default slots, tiers) lives in `src/shared/panels.ts`.

## Golden Rules (from the project creator)

### 1. Lean on existing patterns — DRY, no codebase bloat

- Before introducing a new class, service, store, adapter, or state cache, audit the code already doing similar work (e.g. `AgentSessionService`, `chatStore`, existing Pinia stores, existing stream events/adapters).
- Do not stand up parallel abstractions, duplicate state machines, or redundant helpers. Every new structure is maintenance overhead on top of what is already there.
- Review your own diff before finishing: if something new could have reused an existing pattern, rework it.

### 2. Nuxt UI first — never roll custom CSS when a primitive exists

- `@nuxt/ui` v4 is the component library. In 90%+ of cases custom CSS is unnecessary. Do NOT hand-roll CSS or build HTML controls from scratch when a Nuxt UI component exists (`UButton`, `UInput`, `UCard`, `UDropdownMenu`, `UContextMenu`, `UTabs`, `UTable`, `UCommandPalette`, `UModal`, `UPopover`, etc.).
- Extend through Nuxt UI's own surfaces, in this order of preference:
  - Component props and variants (`color`, `variant`, `size`, `leading-icon`, ...)
  - The `ui` prop for targeted class overrides on internal elements
  - Default and named slots (`#leading`, `#trailing`, `#header`, `#footer`, ...) for layout and content injection
  - Theme tokens in `app.config.ts` and Tailwind utilities
- Before writing UI, look up the component in the Nuxt UI MCP (see below) or the docs. If neither is reachable, read `https://ui.nuxt.com/llms.txt` (full version: `https://ui.nuxt.com/llms-full.txt`). Existing usages in `src/renderer/src/components/` are the reference for house style.

### 3. Collaboration stays at the edges

- Kleron's core is built for one person working on their own machine. Do not bake team/multiplayer infrastructure or cloud services into the core shell. (This is an architecture rule, not positioning: public copy does not describe Kleron as solo-only.)
- Collaboration experiments (e.g. a locally hosted middleman server syncing `.kleron/` project and knowledge files by UUID over Tailscale, `created_by` attribution, keeping those files out of git) must be local-first, lightweight, optional, and isolated — a custom panel widget or a separate process, never a dependency of core workflows.

## MCP Servers

- **`nuxt-ui-remote`** — the official Nuxt UI MCP (`https://ui.nuxt.com/mcp`, HTTP transport). Use it to look up components, props, examples, and composables before building or modifying UI. Registered for Claude Code in `.mcp.json` and for Gemini CLI in `.gemini/settings.json`; Antigravity users add it in the Antigravity MCP store or `mcp_config.json`.

## Architecture Conventions

- **No Nuxt meta-framework runtime** — no Nuxt-specific APIs, SSR, or auto-imports that depend on the Nuxt server engine. `@nuxt/ui` is used purely as a Vue 3 component library.
- **Renderer is a standard Vue 3 SPA** — all features are panels. The Hub (`views/Hub.vue`) is the home surface; `App.vue` renders it directly, and there is no router (Nuxt UI runs with `router: false`). A space stays mounted behind the Hub, so switching to the Hub never tears its grid down (see `spec-hub`, H1–H19). The center of a space's grid holds Chat in Chat Mode and the Editor in Editor Mode.
- **Strict process isolation** — main (`src/main/`) and renderer (`src/renderer/`) communicate only via contextBridge/preload (`src/preload/`). Never import main modules in renderer or vice versa. Shared types live in `src/shared/`.
- **Programmatic panel opens stay off the rails** — every programmatic open (file click, a Settings button, a palette command, an agent opening a doc) goes through the layout store's `resolvePosition` ladder, which only ever targets main-grid groups. Edge rails hold what the active preset seeds there (Agentic and Designer seed Explorer, Agents and Git; Minimal and Writing seed Explorer alone) plus whatever the user places there via a rail's `+` or a drag; direct `api.addPanel` outside the store, `PanelHost`, and the picker is lint-banned. Closing a preset-seeded rail panel and reopening it by command returns it to that rail (recreating the rail if it was dropped); every other panel reopens in the main grid.
- **Every feature ships its own palette entries, shortcuts and settings** alongside it, not in a later polish pass.
- Keep components focused and composable. Prefer small, single-responsibility components.
- Do not over-engineer. Only build what the current phase requires.

### Settings & Theming

- **Settings consumer**: `useSettingsStore` (Pinia) in the renderer.
- **Settings source of truth**: `src/shared/settings/` — add a new key's type in `types.ts`, its default in `defaults.ts` and its metadata in `metadata.ts` (`schema.ts` is the barrel that re-exports them).
- **Settings UI**: every new setting must also be wired into the matching tab component in `src/renderer/src/components/settings/` (a `settingModel(key)` from `useSettingsFields.ts` for the v-model, template control, description). Hand-write a computed only when the control transforms the value or acts after the save — the schema alone does not surface in the UI.
- **Experience modes**: every new feature flag and panel ships its `minTier`. In `metadata.ts`, give the key a `tier`: `{ min: 'lite' | 'nimble' | 'advanced' }` for booleans, `{ values: { … } }` for per-mode defaults, or `'ungated'` for a sub-setting of an already-gated feature, with a one-line reason comment (`tier: 'ungated' // sub-setting of x.enabled`). Advanced never gets its own values, because it is the base. Record non-obvious calls in the Tier decisions table of the `spec-experience-modes` wiki doc. `src/shared/settings/__tests__/modes.test.ts` fails on an undeclared `*.enabled`, `panels.enabled.*`, `chat.allow*` or `chat.show*` key.
- **Theme sync**: the `useThemeSync` composable (initialized once in `App.vue`) is the canonical bridge for Nuxt UI → CodeMirror → xterm theme updates.
- **Theme values**: colours come from the resolved theme tokens in `src/shared/theme/` (`themeHex` reads them as hex for CodeMirror and xterm). Do not hard-code palette hex values.

### Error Handling

- **Never fail silently on user actions** — catch failures and call `notifyError` (`src/renderer/src/utils/notifyError.ts`) with what failed, why, and what to do next. Never `void` a click- or keyboard-handler promise unless the callee reports its own failures (as `useEditorPanel().openFile` does).
- **Classify failures per `src/shared/errorStrategy.ts`** — transient polls stay quiet (`swallowTransient`), while persistent failures report once.
- **Provide actionable remedies** — prefer an action on the toast (Retry, Copy command, Open settings) when one exists.

### Diagnostics

`diagnostics.jsonl` is what testers send back. **Before adding a log line, a structured record or a new tag, read `docs/DIAGNOSTICS.md` § Logging conventions** — it holds the level rules, the tag namespace (new tags go there in the same PR), and how to fold repeats. The rules that apply everywhere:

- `console.debug` in `src/main` never reaches the file: use it only for expected noise. Anything that signals a failure or data at risk is `warn` or higher; fix noise with a budget (`createReportBudget`, `createRepeatCollapser` in `src/shared/diagnostics.ts`), not by lowering the level.
- Never use a bare, unprefixed `console.*`.
- A `catch {}` or `.catch(() => {})` needs a comment saying why the failure is expected; otherwise it logs.
- Put IDs (conversation, space, IPC channel, tab) in `data`, not interpolated into `msg`.

### Code Comments

- **Comment only what the code can't say**: a constraint, a platform quirk, or a bug that would come back. Keep it to 1–3 lines.
- Don't restate names or types, add dividers, or narrate card history. A card or spec id is not a reason on its own.
- **Removing comments is a review, not a sweep**: keep the ones above, shorten the rest or drop them, and never leave a header cut off mid-sentence. Bulk removals go in their own PR, never inside a feature or fix.
- **Treat a comment as a claim, not a fact.** Check it against the code before relying on it. If they disagree, work out which is right and fix the wrong one.
- **Update or delete a comment in the same change as the code it describes.** A wrong comment is worse than none.
- **Never commit commented-out code.** Git history keeps it.
- Reasoning, evidence and sources: `docs/CODE-COMMENTS.md`.

### File References in Chat

- **Always use workspace-relative paths**: e.g. `src/main/adapters/kiro/session.ts` or `[session.ts](src/main/adapters/kiro/session.ts)`.
- **Never use `file:///` URIs, absolute local filesystem paths, or URL-encoded characters (e.g. `%20`)**. Kleron's chat parser turns workspace-relative paths into clickable file pills; `file:///` URIs bypass it.

## Agent Integrations

- **Claude effort levels**: `low`, `medium`, `high`, `xhigh`, `max`, `ultracode` — `max` and `ultracode` are Claude-only (filtered out for non-Claude brands).
- **CLI flags are brand-specific** — do NOT copy flags from one agent CLI to another. Verify each agent's actual flags before implementing.
- When adding new agent/model support, enumerate ALL options upfront — don't ship a partial list and wait for the user to notice missing ones.

## Debugging Approach

- **Third-party UI components** (Dockview, CodeMirror, xterm, etc.): FIRST inspect the rendered DOM for injected classes/themes, THEN check the component's props/API for theme overrides, BEFORE theorizing about CSS specificity. Most styling issues in these libraries are solved by a prop or class override, not custom CSS.
- **ESM/module errors**: when the user suggests a specific cause or restart, investigate that path immediately — check actual import paths, barrel exports, and file extensions before dismissing.
- **General rule**: state a diagnosis hypothesis before editing. Reproduce or inspect before patching. Do not apply speculative fixes in a loop.

## Versioning & Branches

**Before you bump a version, create an integration branch, or cut a release, read `docs/RELEASING.md`.** The rules that apply to every change:

- Feature and fix PRs target the current release's **integration branch** (below), **not `main`**. They don't bump the version.
- Pre-release versions put a dot before the number: `-alpha.N`, `-beta.N`, `-rc.N` (never `-beta10`, which sorts before `-beta2`).
- **Branch names**: card work uses `<workstream-tag>/<short-slug>` (`ws43/spec-spine-data`, `ws16/release-pipeline`); a release's integration branch is `<workstream-tag>/integration`. Work with no workstream uses `<type>/<short-slug>` (`docs/`, `fix/`, `chore/`), matching Conventional Commit types.

**Current release line** (update as releases ship, along with the `NIGHTLY_BRANCH` repo variable):

- **0.28.x**: shipped (0.28.3 is on `main`): the Hub and Spaces (WS35) on the UI 2.0 base. Further patches branch from `main` and are merged forward into the 0.29.0 integration branch.
- **0.28.4**: codebase hardening (WS46–WS49, `spec-codebase-hardening`). Integration branch `0-28-4/integration`; each stream lands on `ws4N/integration` cut from it.
- **0.29.x**: spec-to-ship kanban (WS43). Integration branch `ws43/integration`.
- **Toward 1.0**: menu and keyboard-shortcut polish; release builds and in-app updates (WS16).
- **Later**: theming and UI-scale refactor (accessibility, contrast).

## Workflow

- Commit after each logical unit using Conventional Commits (`type(scope): description`).
- When working a card inside Kleron (where `.kleron/checks.json` is configured), defer end-of-turn lint, typecheck, and full test runs to Kleron's automatic `In Review` Checks (`kleron_task_in_review`); targeted single-file test runs while debugging remain fine. Outside Kleron, or after merging parallel work / before cutting a release, run `npm run lint && npm run typecheck` (CI runs both plus `npm run test:run` on every PR).
- Frontload UI and TypeScript data shapes before dispatching agents on implementation tasks.
- Prefer incremental, reviewable changes — no sweeping refactors outside of scope.
- **Parallel agents**: before spawning them, rebase/pull the base branch in each worktree (the release's integration branch, or `main` when there is none) to avoid stale-base conflicts. When splitting cards across agents, check for file overlap in IPC handler registrations (`src/main/ipc/`), shared types (`src/shared/`), the settings files, and the preload bridge, and serialize cards that touch the same files.
