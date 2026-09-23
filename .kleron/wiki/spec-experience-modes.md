---
title: 'Spec: Experience Modes (Lite / Nimble / Advanced)'
created: '2026-09-23T17:44:55.552Z'
updated: '2026-09-23T18:25:08.983Z'
---
# Spec: Experience Modes (Lite / Nimble / Advanced)

Workstream: **WS24 Experience Modes**. Status: designed 2026-09-23, cards cut. The 2026-09-23 addendum adds workspaces gating, Lite chat bounds, and the changes flow (WS24-9..13).

## 1. Premise

Kleron is shifting from a dev-centric tool toward end users. The feature surface now needs to be tunable, but a separate "lite" installer or a custom installer is overkill. Instead, Kleron ships three **experience modes**. Each mode is a *layer of defaults* over the base settings that decides which panels and features are on:

- **Lite:** the decluttered chat and vibe-coding mode, for non-coding technical professionals who want one UI over their agent CLIs and APIs.
  - Chat Mode only, one open chat, no git or dev-preview surfaces.
  - Every chat is **safely bounded**: always isolated in a worktree, capped effort, no Auto permission mode.
  - Suited to procedural and discovery work.
- **Nimble:** the middle ground. Adds the dev surfaces and mode switching, but keeps the advanced features (Ouro, Panel Widgets, multi-folder workspaces, agent preview control) off.
- **Advanced:** exactly today's defaults.

The mode is the **first onboarding step** and a **hard gate**. Until a mode is picked, only the welcome-page chat works. The user can't open projects or Settings, and agents refuse project and feature tools. Any feature a mode turns off can always be turned back on in Settings, in any mode.

## 2. Locked decisions

| # | Decision | Choice |
|---|---|---|
| D1 | Mode vs individual settings | **Layered, overrides survive.** Effective value = user override ?? mode default ?? base default. A mode is a default layer, never a write. Switching modes keeps every explicit override. |
| D2 | Lite's workspace and chat locks | **Overridable settings**, not hard locks. This covers `layout.allowEditorMode`, `chat.allowMultipleChats`, and the D7–D9 chat bounds. |
| D3 | Existing installs | Migration assigns **Advanced** when `onboarding.completed === true`. There is no visible change for current users; only fresh installs hit the gate. |
| D4 | Dependencies (Whisper/Piper, LSP, Biome/Prettier) | **Out of scope.** Modes gate settings only. A disabled feature simply never triggers its on-demand download. Installer slimming is a separate backlog item (WS24-8, triage). |
| D5 | Governance for new features | **`minTier` + optional per-mode values.** Every feature flag and panel declares the lowest mode it is on in. Non-boolean settings may declare explicit per-mode values. A unit test fails if a new flag or panel doesn't declare one. |
| D6 | Agent during the gate | `kleron_change_settings` may set **only** `experience.mode` while no mode is picked, so the welcome agent can recommend and apply one. All other project and feature tools refuse. |
| D7 | Lite effort | An **effort ceiling setting** (`chat.effortCeiling`, Lite = `medium`) plus a hidden picker (`chat.showEffortPicker`). The clamp happens at one resolve point, so it also bounds restored selections and card kickoff efforts. With the picker hidden, the ceiling is sent explicitly, not the CLI default. |
| D8 | Lite FAFO | Hidden (`chat.allowFafo`, min nimble) and **enforced at the resolve point**: Lite chats always run in a worktree. |
| D9 | Lite permission mode | **Allow Plan, hide Auto** (`chat.allowAutoPermission`, min nimble). A stored `'auto'` resolves to `'default'`. |
| D10 | Non-git projects under forced isolation | **Offer `git init` on open.** If declined, chat sends are blocked with an Initialize action. Never silently fall back to running in the project root. |
| D11 | Landing worktree changes | An **inline Changes card** in chat (all modes; the primary path in Lite). **Apply = squash into the checkout, staged, not committed.** The hard gate is on **leaving the chat** (clear, close, switch, quit → Apply / Discard / Keep for later), not on every turn. |
| D12 | Workspaces | Multi-folder workspaces are **Advanced-only** by default (`workspaces.enabled`, min advanced). |

## 3. Tier table

| Surface | Lite | Nimble | Advanced |
|---|---|---|---|
| Chat, Explorer, Markdown, Wiki, Artifacts, Kanban, Media, Wellbeing panels, Settings | ✓ | ✓ | ✓ |
| Editor, Terminal, Git, Preview, Agents, Insights panels | – | ✓ | ✓ |
| Editor Mode switch (`layout.allowEditorMode`) | – | ✓ | ✓ |
| Multiple open chats (`chat.allowMultipleChats`) | – | ✓ | ✓ |
| FAFO toggle (`chat.allowFafo`) | – | ✓ | ✓ |
| Effort picker (`chat.showEffortPicker`) | – | ✓ | ✓ |
| Effort ceiling (`chat.effortCeiling`) | medium | unlimited | unlimited |
| Auto permission mode (`chat.allowAutoPermission`) | – | ✓ | ✓ |
| Multi-folder workspaces (`workspaces.enabled`) | – | – | ✓ |
| Ouro (panel + `kleron_ouro_*` tools) | – | – | ✓ |
| Panel Widgets | – | – | ✓ |
| Agent preview control (`agents.preview.control`) | – | – | ✓ |

Principles:
- **Advanced adds no mode layer.** It is identical to `SETTINGS_DEFAULTS`. Modes only subtract from or alter the base.
- Features that are **off by default today** keep their base default in every mode (speech, delegator, workstreams, wellbeing timers). `minTier` only controls whether a mode *removes* a base-on feature; it never turns on something that is off by default.
- The Wellbeing *panel* being offered in Lite is separate from the wellbeing *timers* (`wellbeing.enabled`), which stay off by default.
- "One chat" means one **open** chat. Conversation history in the sidebar stays browsable, and picking a conversation swaps the chat zone's occupant.

## 4. Architecture

### 4.1 Mode core (WS24-1)
- `src/shared/settings/modes.ts`:
  - `ExperienceMode = 'lite' | 'nimble' | 'advanced'` and `MODE_ORDER`
  - `resolveModeDefaults(mode) → Partial<SettingsSchema>`, derived from metadata tiers
  - `resolveDefault(key, mode)`
  - Shared mode copy
  - Exported from the `schema.ts` barrel.
- `SettingMetadata` (`src/shared/settings/types.ts`) gains `tier?: { min: ExperienceMode } | { values: Partial<Record<ExperienceMode, V>> } | 'ungated'`. Tiers sit next to each key in `metadata.ts`, not in a separate table.
- New setting **`experience.mode: ExperienceMode | 'unset'`**, default `'unset'`. Use a sentinel string, not `''` ([[reka-select-no-empty-value]]). **All WS24 settings keys land in WS24-1**, so downstream cards don't collide in the schema.
- `SettingsService` already stores only sparse user overrides, and `set()` keeps explicit values even when they equal the default, which is exactly what layering needs. `get`/`getAll` become `{...SETTINGS_DEFAULTS, ...resolveModeDefaults(mode), ...userOverrides}`. A new `getOverrideKeys()` goes over IPC and preload for the UI badges.
- The renderer `useSettingsStore` optimistic `reset` and its merges use `resolveDefault(key, mode)` instead of raw `SETTINGS_DEFAULTS`.
- `migrate.ts`: if `onboarding.completed === true` and there is no `experience.mode` → `'advanced'`.
- **Governance test:** every metadata key ending in `.enabled`, every `chat.allow*` / `chat.show*` key, and every non-internal `PANEL_METADATA` entry declares a tier or an explicit `'ungated'`. The rule is also added to `AGENTS.md` next to the standing policy that each milestone ships its own settings: *new features ship their `minTier`*.

### 4.2 Panel availability (WS24-2)
- Today **no panel is gated**: `panels.defaultVisible.*` only affects first-launch visibility. `PanelMeta` (`src/shared/panels.ts`) gains `minTier` and `featureKey?`:
  - kanban → `kanban.enabled`, wiki → `wiki.enabled`, artifact → `artifacts.enabled` (existing flags reused)
  - every other gateable panel → new `panels.enabled.<id>` booleans
- `isPanelAvailable(id)` in the layout store guards `togglePanel`, `ensurePanel`, `addInstancePanel`, `openWidgetPanel`. It also filters the view-command seeds, the add-tab menu, presets, and layout restore.
- When a mode switch or flag flip makes an open panel unavailable, that panel is closed and dropped from both mode snapshots.

### 4.3 Lite locks (WS24-3)
- `layout.allowEditorMode` (min nimble): `setWorkspaceMode` refuses to switch, and the toggle, command and shortcut are hidden. Turning it off while in Editor Mode falls back to Chat Mode.
- `chat.allowMultipleChats` (min nimble): `openConversationPanel` routes to `replaceChatZoneConversation` instead of spawning a second panel.

### 4.4 Agent and MCP gating (WS24-4)
- `KleronToolGateInput` / `kleronToolGateInput()` (`kleronTools.ts`) gain `modeSelected`, `gitEnabled`, `previewEnabled`, and `ouroEnabled`, with matching `gate*` predicates.
- **Ungated whitelist:** while `modeSelected === false`, only `kleron_change_settings` (restricted to `experience.mode`) and `kleron_workspace_info` are exposed. The project tools refuse with *"Pick an experience mode first."*
- **Steer:** added to the Claude `--append-system-prompt` path (combined with the existing steers) and to the other brands' equivalents.
  - Unset: describe the modes.
  - Set: name the active mode and the features that are off.
  - Isolated chats: tell the agent its changes land only when the user Applies them.

### 4.5 Onboarding gate (WS24-5)
- `OnboardingWizard.vue` gets a new first step, `mode` (`steps/ExperienceModeStep.vue`). It is not skippable, and the mode is written when the step is advanced.
- Dismissing the wizard without a mode **no longer finishes onboarding**.
- While unset: `appStore.openProject` and Settings route to the wizard, and `Welcome.vue` shows a persistent "Choose your mode" CTA.

### 4.6 Switching modes and settings UI (WS24-6)
- An "Experience mode" section in `SettingsGeneral.vue`, a palette command "Switch experience mode…", a `UModal` switch summary (effective delta, "your N customizations are kept"), and *Customized* badges with reset-to-mode-default.

### 4.7 Lite chat bounds (WS24-9, WS24-12)
- **FAFO** (`chat.allowFafo`): hide the composer toggle, palette command, and shortcut. `fafoFor()`, `resolveStreamCwd`, and the one-shot kickoff path all treat FAFO as off.
- **Effort:**
  - One `resolveEffectiveEffort(agent, requested, settings)` used by every send path: composer, restored selection, card kickoff, `/task`, and Ouro/delegate if they pass effort.
  - Clamp to the highest level ≤ `chat.effortCeiling` that the brand supports. With the picker hidden, send the (brand-clamped) ceiling.
  - When the picker is shown, it only offers levels ≤ the ceiling.
- **Permission** (`chat.allowAutoPermission`): the toggle offers Default + Plan, and a stored `'auto'` resolves to `'default'`. Non-Claude brands' auto-approve equivalents are bounded where they exist; each CLI's real flags must be verified.
- **Non-git projects** (WS24-12), whenever FAFO is disallowed:
  - On open, a modal offers `git init` + an initial commit (reusing the `kleron_create_project` init path, respecting `.gitignore`).
  - Declined → chat sends are blocked with an Initialize action.
  - A worktree-creation failure blocks the send instead of falling back to the project root.
  - Where FAFO is allowed, today's warn-and-fallback stays.

### 4.8 Workspaces (WS24-10)
- `workspaces.enabled` (min advanced) hides add/remove folder, switch active repo, save/open workspace (commands, TopMenu, Picker folders section, Explorer, Welcome), and refuses workspace-file opens.
- An already-open multi-root workspace keeps working until closed. `workspace.restoreLast` restores only the PM root while the flag is off.

### 4.9 Changes flow (WS24-11, WS24-13)

Audit (2026-09-23): chat diff cards are informational only. DiffTab **Apply writes to disk without staging**. `mergeWorktree` **auto-commits** with a generic message and does a real merge. The only merge entry points are the Agents panel run cards and the kanban popover, both hidden in Lite.

- **Main (WS24-11):** new `worktreeApplyToIndex` for conversation-bound worktrees:
  1. Commit on the throwaway worktree branch.
  2. Pre-flight conflict check with `git merge-tree --write-tree` (checkout untouched on conflict), and refuse on dirty overlap.
  3. `git merge --squash` → **staged, not committed**.
  4. Discard the worktree only on success.

  Task/kanban worktree Merge keeps its merge-commit behavior (with a better message). DiffTab Apply also `git add`s the file.
- **Renderer (WS24-13):**
  - A persistent Changes card above the composer: "N files · +A −D", a per-file inline diff (reusing ChatDiffCard rendering, no Editor panel required), and **Apply / Discard**.
  - The **leave-chat gate** (clear / close / switch / quit → Apply / Discard / Keep for later), and a sidebar badge for kept changes.
  - Clear still detaches to a fresh conv ([[clear-chat-fake-resume]]), and the worktree stays with the old conversation.

## 5. Out of scope / backlog
- Installer slimming (WS24-8, triage): on-demand Piper and LSP servers, and trimming bundled deps per mode.
- Per-project modes (the mode is global).
- A "Custom" fourth mode. Overrides on top of a mode cover this.

## 6. Verification
- Vitest:
  - migration, `resolveModeDefaults` (incl. `effortCeiling` values), the governance test, and gate predicates with `modeSelected` true or false
  - `resolveEffectiveEffort` matrix, and the FAFO-disallowed cwd resolution
  - `worktreeApplyToIndex` (clean / conflict / dirty overlap)
- GUI (main checkout):
  - A fresh profile opens the wizard on the mode step. Dismissing it leaves the welcome chat only, with projects, Settings and agent `open_project` refused. "Set me up with Lite" in chat sets the mode.
  - In Lite:
    - only Lite panels are offered
    - no Editor Mode, FAFO, or effort controls
    - the permission toggle shows Default/Plan
    - a second conversation replaces the first
    - a card kicked off at `max` runs at medium
    - a plain folder prompts `git init`
    - agent edits accumulate in the Changes card, Apply stages them, and switching chats with pending changes prompts
  - In Nimble: no workspace entry points and no Ouro.
  - Lite → Advanced keeps overrides and the summary modal lists the delta. An existing profile boots into Advanced unchanged.
