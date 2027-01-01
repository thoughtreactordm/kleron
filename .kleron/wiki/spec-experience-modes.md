---
title: 'Spec: Experience Modes (Lite / Nimble / Advanced)'
created: '2026-09-23T17:44:55.552Z'
updated: '2026-10-26T23:50:00.000Z'
---
# Spec: Experience Modes (Lite / Nimble / Advanced)

Workstream: **WS24 Experience Modes**. Status: designed 2026-09-23, cards cut. The 2026-09-23 addendum adds workspaces gating, Lite chat bounds, and the changes flow (WS24-9..13).

## 1. Premise

Kleron is shifting from a dev-centric tool toward end users. The feature surface now needs to be tunable, but a separate "lite" installer or a custom installer is overkill. Instead, Kleron ships three **experience modes**. Each mode is a *layer of defaults* over the base settings that decides which panels and features are on:

- **Lite:** the decluttered chat and vibe-coding mode, for non-coding technical professionals who want one UI over their agent CLIs and APIs.
  - Chat Mode only, one open chat, no git or dev-preview surfaces.
  - Every chat is **safely bounded**: always isolated in a worktree, capped effort, no Auto permission mode.
  - Suited to procedural and discovery work.
- **Nimble:** the middle ground. Adds the dev surfaces and mode switching, but keeps the advanced features (Panel Widgets, multi-folder workspaces, agent preview control) off.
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
| Chat, Explorer, Markdown, Wiki, Artifacts, Kanban, Checks, Media, Wellbeing panels, Settings | ✓ | ✓ | ✓ |
| Editor, Terminal, Git, Preview, Agents, Insights panels | – | ✓ | ✓ |
| Editor Mode switch (`layout.allowEditorMode`) | – | ✓ | ✓ |
| Multiple open chats (`chat.allowMultipleChats`) | – | ✓ | ✓ |
| FAFO toggle (`chat.allowFafo`) | – | ✓ | ✓ |
| Effort picker (`chat.showEffortPicker`) | – | ✓ | ✓ |
| Effort ceiling (`chat.effortCeiling`) | medium | unlimited | unlimited |
| Auto permission mode (`chat.allowAutoPermission`) | – | ✓ | ✓ |
| Multi-folder workspaces (`workspaces.enabled`) | – | – | ✓ |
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
- While unset: `appStore.openProject` and Settings route to the wizard, and the Hub shows a persistent "Choose your mode" CTA (it was `Welcome.vue` before WS35).

### 4.6 Switching modes and settings UI (WS24-6)
- An "Experience mode" section in `SettingsGeneral.vue`, a palette command "Switch experience mode…", a `UModal` switch summary (effective delta, "your N customizations are kept"), and *Customized* badges with reset-to-mode-default.

### 4.7 Lite chat bounds (WS24-9, WS24-12)
- **FAFO** (`chat.allowFafo`): hide the composer toggle, palette command, and shortcut. `fafoFor()`, `resolveStreamCwd`, and the one-shot kickoff path all treat FAFO as off.
- **Effort:**
  - One `resolveEffectiveEffort(agent, requested, settings)` used by every send path: composer, restored selection, card kickoff, `/task`, and Ouro/delegate if they pass effort.
  - Clamp to the highest level ≤ `chat.effortCeiling` that the brand supports. With the picker hidden, send the (brand-clamped) ceiling.
  - When the picker is shown, it only offers levels ≤ the ceiling.
- **Permission** (`chat.allowAutoPermission`): the toggle offers Default + Plan, and a stored `'auto'` resolves to `'default'`. Non-Claude brands' auto-approve equivalents are bounded where they exist; each CLI's real flags must be verified. Audit (WS24-9): Antigravity and Ollama have a Default mode, so the bound applies. Codex (`--dangerously-bypass-approvals-and-sandbox`, codex-cli 0.153) and Cursor (`--force`) exec is inherently autonomous, with no Default mode. They keep Auto/Plan, and the forced worktree bounds them. A sandboxed Codex exec (`--sandbox workspace-write`) was considered and rejected: git in a worktree writes outside the sandbox, and shell network is blocked.
- **Non-git projects** (WS24-12), whenever FAFO is disallowed:
  - On open, a modal offers `git init` + an initial commit (reusing the `kleron_create_project` init path, respecting `.gitignore`).
  - Declined → chat sends are blocked with an Initialize action.
  - A worktree-creation failure blocks the send instead of falling back to the project root.
  - Where FAFO is allowed, today's warn-and-fallback stays.

### 4.8 Workspaces (WS24-10)
- `workspaces.enabled` (min advanced) hides add/remove folder, switch active repo, save/open workspace (commands, TopMenu, Picker folders section, Explorer, Welcome), and refuses workspace-file opens.
- An already-open multi-root workspace keeps working until closed. `workspace.restoreLast` restores only the PM root while the flag is off.
- As built: there is no `workspace.restoreLast` key. The reopen path (`startup.reopenLastProject`, and every `project:setPath`) skips the persisted multi-folder snapshot while the flag is off, and keeps it on disk, so turning the flag back on brings the folders back on the next open. Main also refuses `workspace:addFolder`, `workspace:open` and `workspace:saveAs`. Refusals in the renderer show a toast with an Open Settings action.
- The Picker's Folders rows stay visible for a single folder while a worktree is active, because a folder row is the way back from a worktree. Only Add Folder and Remove from Workspace are hidden. No Kleron MCP tool mutates workspace folders, so nothing on the agent side needed gating.
- There is no drag-drop or OS open-file path for workspace files. The Open Workspace dialog and the three Recent lists (File menu, Picker, Welcome) are the only ways to open one.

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
  - In Nimble: no workspace entry points.
  - Lite → Advanced keeps overrides and the summary modal lists the delta. An existing profile boots into Advanced unchanged.

## 7. Tier decisions (WS24-7)

The audit on 2026-09-29 walked all 232 keys in `metadata.ts` and all 18 panels. Every governed key declares a tier, and every panel matches the § 3 table. The calls below are the non-obvious ones. Every `'ungated'` tier carries a one-line reason comment in `metadata.ts`, and the governance test enforces it. User-facing summary: [[experience-modes]].

| Key or surface | Tier | Why |
|---|---|---|
| `theme.colorSource` | ungated, every mode | Optional Linux appearance preference, off by default; desktop palette sync does not add workflow complexity. |
| `ollama.diskBudgetMiB`, `ollama.diskReserveMiB`, `ollama.evalAutoEvict`, `ollama.evalBestBy`, `ollama.hwfit.manualVramMiB` (WS33) | ungated | Sub-settings of `ollama.enabled`. The first four protect the user's disk and models, so every mode has them, and agents can read but not change them. |
| `ollama.enabled` | min lite, off by default | Gates all Ollama use, including the Catalog, Hardware fit and A/B test tabs in Settings → Local Models. Off for new installs, so nothing contacts Ollama until the user asks; installs from before the change keep it on. |
| `agents.mcp.enabled` | min lite | MCP carries the kanban, wiki and `ask_user` tools, and it is how the WS24-4 gate reaches agents at all. Lite needs it. |
| `agents.planFlow.enabled` | min lite | Lite keeps Plan permission (D9), and plan cards are how a plan reaches the user. |
| `muse.trustedFolders` | ungated | Folders the user trusted for Muse by hand from the chat, empty by default. A chat in a worktree trusts its project's main folder, which covers every worktree. Agents can read but not change it, because it lets a folder's own MCP servers run. |
| `agents.delegator.enabled` | min advanced | Off by default, so no mode changes it. The tier marks it as an orchestration extra. |
| `workstreams.enabled`, `wellbeing.enabled`, `chat.speech.enabled` | min lite | Off by default everywhere (§ 3 principle 2). The tier only records that Lite may turn them on. |
| `history` panel | nimble via `panels.enabled.git` | Commit history is part of the Git surface, so it shares Git's flag. |
| `editor.lsp.enabled`, `editor.hover.enabled` | ungated | The LSP only attaches inside the Editor panel, which is Nimble. Lite never starts a server, and Nimble keeps IntelliSense as part of the editor. |
| `editor.formatOnSave` | base (off) in every mode | Off by default. The editor it belongs to is already gated. |
| `chat.densityMode` | base (`default`) in every mode | Lite users still need to see what an isolated agent is doing before they Apply. `quiet` hides tool calls and `compact` collapses rounds. **Alternative for sign-off:** Lite = `compact`. |
| `chat.tools.autoExpandMode` | base (`active-only`) | Same reasoning as density. |
| `general.minimalTopMenu` | base (off) | Gating already hides Lite's menu entries. A `true` Lite value would also break the rule that a mode never turns on something that is off by default. |
| `preview.autoStartOnProjectOpen` | base (off) | Off by default, and the Preview panel is Nimble. |
| `explorer.hideIgnoredFiles` | base (off) | Same rule as above. Ignored-file status is also not emitted yet (backlog), so it would do nothing. |
| Kiro brand, `kiro.turnTimeoutMs`, `kiro.idleTimeoutMinutes` (WS28-2) | ungated, every mode | Like Claude, Codex and Cursor, Kiro has no `*.enabled` flag. Only the `cli.kiro` capability gates it, and only on whether `kiro-cli` is installed and new enough. The two timeouts are runtime tuning for that brand, not features. |
| `antigravity.endCommandsOnClose` (WS21-37) | min nimble | Off by default, so no mode changes it. It ends processes behind the scenes when a Gemini chat closes, which a Lite user has no way to see or recover from; Nimble has the Agents panel and terminals to notice a stopped build. Not Advanced-only: it is a safety preference, not orchestration. |
| `familiar.enabled` (WS31-7) | min advanced | spec-familiar D12: Familiar is Advanced-only and off by default, so no mode changes it. The tier records that only Advanced may turn it on. |
| `familiar.name`, `familiar.role`, `familiar.maxConcurrentRuns`, `familiar.defaultDailyCapUsd`, `familiar.runTimeoutMinutes` (WS31-7) | ungated | Sub-settings of `familiar.enabled`. |
| `familiar.closeToTray`, `familiar.startAtLogin` (WS31-17) | ungated | Sub-settings of `familiar.enabled`, and inert while it is off: with Familiar off, closing quits as before and the login item is removed. |
| `notifications.os.enabled` (WS34-1) | min lite | spec-notifications §3.3: every mode wants to hear when an agent waits on it. On by default. |
| `notifications.ntfy.enabled` (WS34-4) | min nimble | spec-notifications §3.3: phone pushes need an external relay and a phone app, which is setup Lite doesn't ask for. Off by default, so no mode changes it. `lite` stays the alternative if phone pushes should be part of the simplest mode (spec-notifications §7). |
| `startup.openAgents` | n/a | The card's candidate list names it, but the key does not exist. |
| ~~`panels.enabled.inspector`~~ (WS3-16, WS3-19; removed 2026-12-06 with the panel) | min nimble | spec-widget-sdk-inspectors W11 and §8: Advanced until a second project domain was validated. The worldbuilding vault held up in WS3-19, so it moved to Nimble. Lite waits on the vault findings §8 1–3 (duplicate basenames, where creates land, file-name ids). |
| Delegator router, wellbeing timers, TTS/STT, `widgets.enabled` | ungated | Sub-settings of a flag that is already gated. |
| Pending cards (WS24-9, -10, -13) | as § 3 | Their keys (`chat.allowFafo`, `chat.showEffortPicker`, `chat.effortCeiling`, `chat.allowAutoPermission`, `workspaces.enabled`) already carry tiers from WS24-1. They stay `hidden` until each card wires its control. WS24-9 unhid the four chat-bound keys (Settings → Chat → Guardrails). WS24-10 unhid `workspaces.enabled` (Settings → General). |
| Distill to Wiki (WS62-5, spec-chat-compaction CC8) | via `wiki.enabled` | No key of its own. It only writes wiki docs, so the HUD button, divider action and palette command follow the Wiki's flag (any mode where the Wiki is on). |
| `chat.compaction.httpEnabled` (WS62-6, spec-chat-compaction CC5, CC11) | min lite | On by default. It keeps long Ollama and HTTP gateway chats inside their context window with no setup, and never deletes scrollback, so Lite needs it as much as any mode. |
| `chat.compaction.httpTriggerRatio`, `chat.compaction.httpKeepToolTurns` (WS62-6) | ungated | Sub-settings of `chat.compaction.httpEnabled`. |
| Manual `/compact` on HTTP and Ollama chats (WS62-6, CC4) | ungated, every mode | No key of its own, like `/compact` on the CLI brands. It works even with `chat.compaction.httpEnabled` off, which only turns off the automatic stages. |
| `chat.handoff.enabled` (WS73-4, WS73-5, spec-mid-chat-agent-handoff AH12) | min lite | On by default. Seamless mid-chat agent handoff and collapsible handoff dividers keep switching models or brands predictable with no setup, so Lite gets it alongside Nimble and Advanced. |
| `chat.handoff.mode` (WS73-4, WS73-5, spec-mid-chat-agent-handoff AH12) | `values: { lite: 'auto' }` | Defaults to `'auto'` everywhere. Lite pins `'auto'` so users do not have to choose between verbatim and summarized handoff modes; Nimble and Advanced expose `'verbatim'` and `'summary'` overrides. |
| `chat.handoff.verbatimTokenBudget`, `chat.handoff.keepRecentTurns` (WS73-4, WS73-5) | ungated | Sub-settings of `chat.handoff.enabled` (and inert when handoff is off). |
| `checks` panel (WS70-5, spec-checks-handback C9) | min lite (ungated) | No `panels.enabled.checks` flag. Checks run in every mode whenever `.kleron/checks.json` is present (including Lite via Kanban In Review and chat checks cards), and clicking any checks badge opens this panel instead of a Terminal tab (which is hidden in Lite). |

Copy check: the WS24-4 steer derives its "features off" list from these tiers, so it matches by construction. The shared mode copy that the WS24-5 step and switch modal use now names Editor Mode and FAFO under Nimble.
