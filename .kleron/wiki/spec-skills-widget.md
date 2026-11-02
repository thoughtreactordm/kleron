---
title: 'Spec: Skills widget (skills.sh search and install)'
created: '2026-11-02T02:31:24.395Z'
updated: '2026-11-02T02:31:24.395Z'
---
# Spec: Skills widget (skills.sh search and install)

> **Status:** draft spec (2026-11-01), written by Familiar from an owner Tell. Not materialized: no workstream or cards yet. Context: [[panel-widgets-api-design]], [[spec-experience-modes]].

## 1. Premise

[skills.sh](https://skills.sh) is Vercel's open directory of agent skills (`SKILL.md` folders), with a CLI, `npx skills`, that installs them into agent-specific skill directories. Today a Kleron user who wants a skill leaves the app, browses the site, copies a command and works out the right `--agent` flags for each CLI they use.

The **Skills widget** puts that whole loop in one Kleron panel:

1. Search the skills.sh registry.
2. Pick a result and choose the targets: **one agent, several agents, or every available agent** that can use skills.
3. Install. Kleron runs the `npx skills add …` command **in a visible Terminal tab**, so the user sees exactly what runs and what it writes.

## 2. What we know about skills.sh (verify in card 1)

The page could not be fetched directly while this spec was written. The facts below come from web search: Vercel docs, the `vercel-labs/skills` README and community guides. **Card 1 must confirm each one before any code depends on it.**

| Fact | Source confidence |
|---|---|
| `npx skills find <query>` searches the registry; with no query it runs an interactive search | Vercel docs (high) |
| `npx skills add <owner/repo>` installs; `--skill <name>` picks one skill from a repo that holds several; `--list` lists a repo's skills; `--all` installs all of them | README (high) |
| `-a, --agent <agents...>` targets agents (e.g. `claude-code`, `codex`); `--agent '*'` targets every agent the CLI knows | README (high) |
| `-g` installs to the user (global) directory instead of the project; `-y` skips prompts | README and examples (high) |
| `DISABLE_TELEMETRY=1` or `DO_NOT_TRACK=1` turns telemetry off; it is off in CI automatically | README (high) |
| A JSON endpoint, `https://skills.sh/api/skills`, returns `{ skills: [{ name, installs, topSource, … }], hasMore }` | Community guides only (**low**). No official docs found |
| The CLI supports about 70 agents. Kiro and Antigravity ids are unconfirmed (one mirror tells Kiro users to add skills to a custom agent's resources by hand) | README count (high), ids (**low**) |

Treat the HTTP API as **unofficial**. The design keeps one seam (`SkillsRegistry`) so a switch to the CLI fallback (§4.2) costs one file.

## 3. Decisions

| # | Decision | Choice | Why |
|---|---|---|---|
| D1 | Host | A **builtin** Kleron widget (`id: 'skills'`, trusted in-process Vue) with `surfaces: ['gadget', 'panel']`, like Todo. **Not** an external `~/.kleron/widgets/` widget | The external widget bridge forbids terminal/pty and MCP on purpose ([[panel-widgets-api-design]] Q5). Installing skills is exactly the confused-deputy power it cuts. A builtin needs no new bridge capability, and the sandbox stays tight |
| D2 | Where search runs | **Main process**, behind IPC `skills:search`. The renderer never fetches skills.sh | The renderer CSP and process isolation. Main can cache, time out and classify errors per `src/shared/errorStrategy.ts` |
| D3 | How installs run | A **visible Terminal tab** via `useTerminalStore().openTab({ cwd, command, groupId })` (`src/renderer/src/stores/terminal.ts:156`). No hidden child process | The owner asked for it to run in the terminal. The user sees the CLI's output, prompts and errors, and can rerun it. This reuses the existing PTY path, so no new runner |
| D4 | Who builds the command | One pure, tested shared function, `buildSkillsAddCommand(req, dialect)` in `src/shared/skills.ts`. It validates every input and quotes per shell dialect (`posix`, `fish`, `powershell`, from `TerminalShellInfo.dialect`) | The registry is third-party data. A skill name must never inject shell. One builder, used by the UI preview and the install, so what the user sees is what runs |
| D5 | Target model | **Kleron brands mapped to skills CLI agent ids** (`SKILLS_AGENT_IDS` in `src/shared/skills.ts`). "All available" = every mapped brand whose CLI Kleron detects as installed. It **never** sends `--agent '*'` | `--agent '*'` writes into 70 agents' folders the user doesn't have. "Available agents who can use them" means the ones on this machine |
| D6 | Scope | **Project** (cwd = active repo, matching Terminal and Preview, see [[preview-follows-active-repo]]) by default. A **Global** switch adds `-g` | Project skills are reviewable in git. Global is one click away |
| D7 | Consent | Install always shows a confirm step with the exact command, the source repo and a link to it on skills.sh. Nothing installs on a single click | A skill is third-party instructions that agents will follow. The user should see the source before it lands |
| D8 | Non-interactive | Add `-y` only after the confirm step. Telemetry follows a setting (default **off**: the command is prefixed with `DISABLE_TELEMETRY=1`, written per dialect) | Kleron is local-first (Golden Rule 3) |
| D9 | Tier | `{ min: 'nimble' }` | It needs the Terminal panel, which is Nimble and up. Record this in the Tier decisions table of [[spec-experience-modes]] |

### 3.1 Brand → skills agent id (draft; card 1 confirms)

From `AGENT_BRAND_LABELS` in `src/shared/agentBrands.ts`:

| Kleron brand | skills `--agent` id | Notes |
|---|---|---|
| `claude` | `claude-code` | Confirmed in README examples |
| `openai` (Codex CLI) | `codex` | Confirmed in README examples |
| `cursor` | `cursor` | Named in the README headline |
| `antigravity` | `antigravity`? | Unconfirmed. Drop it from the map if the CLI has no id |
| `kiro` | `kiro`? | Unconfirmed. If unsupported, show it disabled with "Kiro loads skills through a custom agent's resources" |
| `ollama`, `openrouter`, `vercel-gateway`, `kimi` | none | Kleron's own runtime (KRA) is not a skills consumer today. Listed as an open question (§8) |

A brand with no id is **never offered** as a target. "Available" = mapped **and** detected. Reuse the agent detection the agent picker already uses. Don't add a new probe.

## 4. Architecture

```
renderer                                main
SkillsPanel.vue ──skills:search──▶  SkillsRegistry (HTTP, cache 5 min)
     │                                   └─ fallback: parse `npx skills find`
     │ buildSkillsAddCommand (shared)
     ▼
useTerminalStore().openTab({ cwd, command })  ──▶ existing terminalSpawn / node-pty
     │ watch tab.status / exitCode
     ▼
toast on success · notifyError (Retry / Show terminal) on failure
```

### 4.1 Shared types (`src/shared/skills.ts`)

```ts
export interface SkillSearchResult {
  name: string          // skill name, validated ^[a-z0-9][a-z0-9._-]*$
  source: string        // owner/repo, validated ^[\w.-]+\/[\w.-]+$
  description?: string
  installs?: number
  url: string           // https://skills.sh/… page, opened via shell.openExternal
}

export interface SkillsSearchResponse { results: SkillSearchResult[]; hasMore: boolean }

export type SkillsAgentId = 'claude-code' | 'codex' | 'cursor' /* | … per card 1 */

export interface SkillInstallRequest {
  source: string
  skill?: string        // omitted = whole repo (asks the CLI with --list first? see §8)
  agents: SkillsAgentId[]   // ≥ 1, never '*'
  global: boolean
  telemetry: boolean
}

export function buildSkillsAddCommand(req: SkillInstallRequest, dialect: ShellDialect): string
```

The builder throws on an invalid name, source or empty agents list. Results that fail validation are **dropped in main**, with one diagnostics log line, before they reach the renderer.

### 4.2 `SkillsRegistry` (main)

- `src/main/services/SkillsRegistry.ts` with one method: `search(query, page)`.
- HTTP: `net.fetch` to the endpoint card 1 confirms, 8 s timeout, and an in-memory LRU cache keyed by query (5 min).
- **Fallback** (used when the endpoint is missing or changes shape): run `npx skills find <query>` non-interactively with `buildAgentSpawnEnv` (login PATH), `NO_COLOR=1`, and parse its output. Card 1 decides whether this is needed at all.
- IPC handler in `src/main/ipc/` (`skills:search`), with a preload bridge entry `window.api.skillsSearch`. A failure returns a classified error: offline/timeout is transient, a schema change is persistent and reported once.

### 4.3 Install flow (renderer)

1. The user picks targets and scope, then **Install**.
2. A confirm `UModal` shows the exact command (rendered with the same builder), the source link and the target directory scope.
3. On confirm: `openTab({ cwd: activeRepoRoot, command })` in the primary terminal group, then focus the Terminal panel. Reuse the reuse-else-spawn panel helper, so a closed Terminal panel opens.
4. The widget watches the tab's `status`/`exitCode` (the store toasts only for agent tabs, so the widget owns its own result):
   - `0` → success toast ("Installed *x* for Claude Code, Codex") and the row shows an **Installed** badge for this session.
   - non-zero → `notifyError` with what failed, the exit code, and the actions **Show terminal** and **Retry**.
5. An install never runs while another install from the widget is still running in the same repo. Queue it or disable the button, so two CLIs never write the same folder at once.

## 5. UI (Nuxt UI first)

One panel, top to bottom. No `<style scoped>`; semantic utilities and `type-*` classes only.

- **Search:** `UInput` (leading `i-lucide-search`, debounced 300 ms, `loading` while in flight). Empty query = a short hint, not a request.
- **Results:** a list of rows (name, source `owner/repo` as a muted `UBadge`, install count, description clamped to two lines). Row actions are a `UButton` **Install…** and a `UButton` icon that opens the skills.sh page. `UPagination` or **Load more** when `hasMore`. Use `UEmpty` for no results and offline.
- **Targets** (sticky footer or the confirm modal): a `USelectMenu` with `multiple`, listing available agents with brand icons from `AGENT_BRAND_ICONS`. A first item **All available agents** toggles the whole set. Unavailable or unmapped brands are shown disabled with a reason tooltip. `USwitch` **Global (user directory)**. Defaults come from settings.
- **Confirm:** `UModal` with the command in a read-only code block plus a **Copy command** button, then **Install** / **Cancel**.
- **Gadget:** a bottom-bar trigger (`i-lucide-sparkles` or `i-lucide-package-plus`). A click opens or focuses the panel (Q1 of [[panel-widgets-api-design]]).

No colored left-stripe on rows ([[no-left-accent-borders]]).

## 6. Settings, palette, shortcut (ship with the feature)

Settings schema (`src/shared/settings/schema.ts`), wired into the Widgets tab (`src/renderer/src/components/settings/`), with tiers in `src/shared/settings/metadata.ts`:

| Key | Type / default | Tier |
|---|---|---|
| `skills.enabled` | boolean, `true` | `{ min: 'nimble' }` (it needs the Terminal) |
| `skills.defaultAgents` | `'all-available' \| SkillsAgentId[]`, `'all-available'` | `'ungated'` (sub-setting of skills.enabled) |
| `skills.defaultGlobal` | boolean, `false` | `'ungated'` (sub-setting of skills.enabled) |
| `skills.telemetry` | boolean, `false` | `'ungated'` (sub-setting of skills.enabled) |

Command palette: **Skills: Search skills…** (opens the panel and focuses the search) and **Open Skills Widget** (registry-driven, as other widgets are). Shortcut: `skills.search`, unbound by default and listed in the shortcut settings.

## 7. Card breakdown (to materialize)

| # | Card | Scope | Depends on |
|---|---|---|---|
| 1 | Probe: skills.sh API and CLI | Confirm the endpoint, its query params and response shape; the `find` output format; `add` flags; the exact agent ids for Claude, Codex, Cursor, Antigravity and Kiro; where each one writes, project vs `-g`; Windows `npx` behaviour in PowerShell. Update §2 and §3.1 here. No product code | none |
| 2 | Shared types + command builder | `src/shared/skills.ts`: types, validators, `SKILLS_AGENT_IDS`, `buildSkillsAddCommand` for all three dialects, with unit tests that include injection attempts | 1 |
| 3 | Search service + IPC | `SkillsRegistry`, cache, CLI fallback if card 1 needs it, `skills:search` handler, preload bridge, error classification | 2 |
| 4 | Widget panel UI | Builtin widget registration (gadget + panel), `SkillsPanel.vue`, search/results/targets with Nuxt UI | 3 |
| 5 | Install via Terminal | Confirm modal, `openTab`, exit tracking, `notifyError` with Retry/Show terminal, one install per repo at a time | 2, 4 |
| 6 | Settings, palette, shortcut, tier | Schema and metadata keys, the Widgets settings tab, palette entries, `skills.search` shortcut, a Tier decisions row | 4 |

File overlap: cards 3 and 6 both touch the preload bridge or settings schema, so run them serially. Cards 4 and 5 share `SkillsPanel.vue`, so run them serially too.

## 8. Open questions

1. **KRA brands.** Should Kleron's own runtime (Ollama, OpenRouter, Vercel Gateway, Kimi) read installed skills from a Kleron skills folder? Today they are not offered as targets.
2. **Whole-repo installs.** When a result is a repo that holds several skills, should the widget first list them (`--list`) and let the user tick a subset?
3. **Installed view and remove.** A second tab listing installed skills per agent (via the CLI's list/remove commands if card 1 finds them) would close the loop. It is deferred from v1.
4. **Worktrees.** Should a project-scoped install go to the active repo only, or also to a chat's worktree? Default to the active repo; revisit if it's confusing.

## 9. Out of scope (v1)

- Installing from an external (sandboxed) widget, or adding a terminal capability to the widget bridge.
- Publishing or authoring skills.
- `--agent '*'`.
- Auto-updating installed skills.
