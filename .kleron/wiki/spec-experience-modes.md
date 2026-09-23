---
title: 'Spec: Experience Modes (Lite / Nimble / Advanced)'
created: '2026-09-23T17:44:55.552Z'
updated: '2026-09-23T17:44:55.552Z'
---
# Spec: Experience Modes (Lite / Nimble / Advanced)

Workstream: **WS24 Experience Modes**. Status: designed 2026-09-23, cards cut.

## 1. Premise

Kleron is shifting from a dev-centric tool toward end users. The feature surface now needs to be tunable, but a separate "lite" installer or a custom installer is overkill. Instead, Kleron ships three **experience modes**. Each mode is a *layer of defaults* over the base settings that decides which panels and features are on:

- **Lite:** the decluttered chat and vibe-coding mode, for non-coding technical professionals who want one UI over their agent CLIs and APIs. Chat Mode only, one open chat, no git or dev-preview surfaces. Suited to procedural and discovery work.
- **Nimble:** the middle ground. Adds the dev surfaces and mode switching, but keeps the advanced features (Ouro, Panel Widgets, agent preview control) off.
- **Advanced:** exactly today's defaults.

The mode is the **first onboarding step** and a **hard gate**. Until a mode is picked, only the welcome-page chat works. The user can't open projects or Settings, and agents refuse project and feature tools. Any feature a mode turns off can always be turned back on in Settings, in any mode.

## 2. Locked decisions

| # | Decision | Choice |
|---|---|---|
| D1 | Mode vs individual settings | **Layered, overrides survive.** Effective value = user override ?? mode default ?? base default. A mode is a default layer, never a write. Switching modes keeps every explicit override. |
| D2 | Lite's Chat-Mode-only and single-chat locks | **Overridable settings** (`layout.allowEditorMode`, `chat.allowMultipleChats`), not hard locks. |
| D3 | Existing installs | Migration assigns **Advanced** when `onboarding.completed === true`. There is no visible change for current users; only fresh installs hit the gate. |
| D4 | Dependencies (Whisper/Piper, LSP, Biome/Prettier) | **Out of scope.** Modes gate settings only. A disabled feature simply never triggers its on-demand download. Installer slimming is a separate backlog item. |
| D5 | Governance for new features | **`minTier` + optional per-mode values.** Every feature flag and panel declares the lowest mode it is on in. Non-boolean settings may declare explicit per-mode values. A unit test fails if a new flag or panel doesn't declare one. |
| D6 | Agent during the gate | `kleron_change_settings` may set **only** `experience.mode` while no mode is picked, so the welcome agent can recommend and apply one. All other project and feature tools refuse. |

## 3. Tier table

| Surface | Lite | Nimble | Advanced |
|---|---|---|---|
| Chat, Explorer, Markdown, Wiki, Artifacts, Kanban, Media, Wellbeing panels, Settings | ✓ | ✓ | ✓ |
| Editor, Terminal, Git, Preview, Agents, Insights panels | – | ✓ | ✓ |
| Editor Mode switch (`layout.allowEditorMode`) | – | ✓ | ✓ |
| Multiple open chats (`chat.allowMultipleChats`) | – | ✓ | ✓ |
| Ouro (panel + `kleron_ouro_*` tools) | – | – | ✓ |
| Panel Widgets | – | – | ✓ |
| Agent preview control (`agents.preview.control`) | – | – | ✓ |

Principles:
- **Advanced adds no mode layer.** It is identical to `SETTINGS_DEFAULTS`. Modes only subtract from or alter the base.
- Features that are **off by default today** keep their base default in every mode (speech, delegator, workstreams, wellbeing timers). `minTier` only controls whether a mode *removes* a base-on feature; it never turns on something that is off by default.
- The Wellbeing *panel* being offered in Lite is separate from the wellbeing *timers* (`wellbeing.enabled`), which stay off by default.
- "One chat" means one **open** chat. Conversation history in the sidebar stays browsable, and picking a conversation swaps the chat zone's occupant.

## 4. Architecture

### 4.1 Mode core
- `src/shared/settings/modes.ts`:
  - `ExperienceMode = 'lite' | 'nimble' | 'advanced'` and `MODE_ORDER`
  - `resolveModeDefaults(mode) → Partial<SettingsSchema>`, derived from metadata tiers
  - `resolveDefault(key, mode)`
  - Exported from the `schema.ts` barrel.
- `SettingMetadata` (`src/shared/settings/types.ts`) gains `tier?: { min: ExperienceMode } | { values: Partial<Record<ExperienceMode, V>> } | 'ungated'`. Tiers sit next to each key in `metadata.ts`, not in a separate table.
- New setting **`experience.mode: ExperienceMode | 'unset'`**, default `'unset'`. Use a sentinel string, not `''` ([[reka-select-no-empty-value]]).
- `SettingsService` already stores only sparse user overrides, and `set()` keeps explicit values even when they equal the default, which is exactly what layering needs. `get`/`getAll` become `{...SETTINGS_DEFAULTS, ...resolveModeDefaults(mode), ...userOverrides}`. A new `getOverrideKeys()` goes over IPC and preload for the UI badges.
- The renderer `useSettingsStore` optimistic `reset` and its merges use `resolveDefault(key, mode)` instead of raw `SETTINGS_DEFAULTS`.
- `migrate.ts`: if `onboarding.completed === true` and there is no `experience.mode` → `'advanced'`.
- **Governance test:** every metadata key ending in `.enabled`, and every non-internal `PANEL_METADATA` entry, declares a tier or an explicit `'ungated'`. The rule is also added to `AGENTS.md` next to the standing policy that each milestone ships its own settings: *new features ship their `minTier`*.

### 4.2 Panel availability
- Today **no panel is gated**: `panels.defaultVisible.*` only affects first-launch visibility. `PanelMeta` (`src/shared/panels.ts`) gains `minTier` and `featureKey?`:
  - kanban → `kanban.enabled`, wiki → `wiki.enabled`, artifact → `artifacts.enabled` (existing flags reused)
  - every other gateable panel → new `panels.enabled.<id>` booleans, following the existing `panels.defaultVisible.<id>` pattern
- `isPanelAvailable(id)` in the layout store guards the open chokepoints: `togglePanel`, `ensurePanel`, `addInstancePanel`, `openWidgetPanel`. It also filters the view-command seeds in `usePanelCommands.ts`, the add-tab menu, presets, and layout restore.
- When a mode switch or flag flip makes an open panel unavailable, that panel is closed and dropped from both mode snapshots.

### 4.3 Lite locks
- `layout.allowEditorMode` (min nimble): `setWorkspaceMode` refuses to switch, and the `layout:toggle-mode` command and header toggle are hidden. Turning it off while in Editor Mode falls back to Chat Mode.
- `chat.allowMultipleChats` (min nimble): `openConversationPanel` routes to `replaceChatZoneConversation` instead of spawning a second panel.

### 4.4 Agent and MCP gating (main)
- `KleronToolGateInput` / `kleronToolGateInput()` (`kleronTools.ts`) gain `modeSelected`, `gitEnabled`, `previewEnabled`, and `ouroEnabled`, with matching `gate*` predicates on the git, preview, and ouro tools. Kanban, wiki, artifacts, and delegator are already gated.
- **Ungated whitelist:** while `modeSelected === false`, only `kleron_change_settings` (restricted to `experience.mode`) and `kleron_workspace_info` are exposed. `kleron_open_project` / `kleron_create_project` return *"Pick an experience mode first (Lite / Nimble / Advanced)."*
- **Steer:** added to the Claude `--append-system-prompt` path (combined with the existing steers, since a repeated flag keeps only its last value) and to the equivalent paths for other brands.
  - Before a mode is picked: describe the three modes so the agent can recommend one.
  - After: state the active mode and the features that are off, so agents stop suggesting them.

### 4.5 Onboarding gate (renderer)
- `OnboardingWizard.vue` gets a new first step, `mode` (`steps/ExperienceModeStep.vue`), with three choice cards carrying descriptions and the tier summary. It is not skippable, and `onboarding.isStepValid('mode')` requires a selection.
- Dismissing the wizard without a mode **no longer finishes onboarding**. `onboarding.completed` stays false and the wizard reopens next launch.
- While `experience.mode === 'unset'`:
  - `appStore.openProject` reopens the wizard instead of opening the project.
  - Settings (panel, slideover, `openSettingsSection`) is blocked.
  - `Welcome.vue` shows a persistent "Choose your mode" CTA above the chat.

### 4.6 Switching modes and settings UI
- An "Experience mode" section at the top of `SettingsGeneral.vue`, plus `useSettingsSearch.ts` entries.
- A palette command "Switch experience mode…".
- Switching opens a `UModal` summary listing panels and features gained or lost, and "your N customizations are kept".
- Tier-gated settings show a *Mode default* / *Customized* badge (UFormField hint slot) with a reset-to-mode-default action.

## 5. Out of scope / backlog
- Installer slimming: on-demand Piper and LSP servers, and trimming bundled deps per mode.
- Per-project modes (the mode is global).
- A "Custom" fourth mode. Overrides on top of a mode cover this.

## 6. Verification
- Vitest: migration, `resolveModeDefaults`, the governance test, and gate predicates with `modeSelected` true or false.
- GUI (main checkout):
  - A fresh profile opens the wizard on the mode step. Dismissing it leaves the welcome chat only. Opening a project, opening Settings, and agent `open_project` are all refused. "Set me up with Lite" in chat sets the mode.
  - In Lite: only Lite panels are offered, the Editor Mode toggle is hidden, and a second conversation replaces the first. Enabling Git shows it and marks it *Customized*.
  - Lite → Advanced keeps the Git override, restores everything else, and the summary modal lists the delta.
  - An existing profile (`onboarding.completed: true`) boots into Advanced with no visible change.
