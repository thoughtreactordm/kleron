---
title: 'Spec: Hub 2.0'
created: '2026-12-30T15:18:00.000Z'
updated: '2026-12-30T16:22:00.000Z'
---

**Status:** Locked for implementation, 2026-12-30. Workstream **WS73** (`ws73/integration`, 12 cards across P1–P5). Pre-requisite surface ahead of Detached Spaces (P4+), Kleron Sync/Cloud, and Remote.
**Related:** [[spec-hub]], [[spec-familiar-squad]], [[spec-squad-hardening]], [[spec-experience-modes]], [[spec-spaced-panels]], [[spec-notifications]]
**Reference Mock:** `scripts/mocks/local/hub-v2/` (gitignored local mock; artifact: *Hub 2.0 — Final Locked Mock*)

---

## Summary

Hub 2.0 upgrades the Hub from a half-wired 3-column launch screen into a calm, conversation-first command surface that rivals dedicated chat workspaces while coordinating live Spaces, multi-space **Missions**, **Familiars**, and first-run onboarding — **without turning into a dashboard**.

Everything revolves around a hub-and-spoke spatial model:

- **Center (Hub):** clean, prose-first conversation (`HubBackdrop` + floating `fx-panel` surfaces, **Calm Pulse** entry) for cross-space chat, **Missions**, conversational new-project setup, and inline first-run onboarding.
- **Left Strip (Context):** live/idle Spaces with contextual action sub-lines, consolidated **Familiars** (retiring `"Squad"`), and elevated at-a-glance **Agent Usage** readouts (which remain in the bottom bar inside Spaces).
- **Adjoined Right Sidebar (Spokes & Queue):** auto-hidden until summoned; hosts Space Quick-Act threads, Familiar threads, and the auto-advancing **Needs-You Queue** so decisions never force a full space switch or hijack the center thread.

---

## Why Hub 2.0

Auditing the current Hub (`src/renderer/src/views/Hub.vue`) and onboarding/dispatch paths surfaced six structural gaps that block Detached Spaces, Sync, and Remote:

1. **Dashboard noise vs. missing agency:** The center wastes vertical space on a static logo/greeting header, while the right column permanently stacks `HubNeedsYou` over `HubSquadBox`. Despite all that chrome, running agents in `SpacePeek` are unclickable plain text, and `AskUserQuestion` / `ExitPlanMode` cannot be answered in place (`actions: []` in `useNeedsYou.ts`).
2. **Fragmented Familiar surfaces & split terminology:** Familiars appear in the left rail footer (`FamiliarTiles`), the right column (`HubSquadBox` / `HubSquadRow`), `HubNeedsYou`, `FamiliarPeek`, and `FamiliarThreadPopover` — with three separate pause controls, four drifting status-to-text mappers, and mixed `"Squad"` vs. `"Familiar"` copy.
3. **Polling-only cross-space execution:** `kleron_space_dispatch` tags chats with `origin: { kind: 'hub', conversationId }`, but dispatched runs never wake or notify the originating Hub chat on completion or `needs-you`. There is no structured multi-space goal/milestone flow or worktree settlement.
4. **Disconnected onboarding & Experience Mode friction:** `OnboardingWizard.vue` is a blocking modal ending in *"Open a project to get started."* `experience.mode` (`Lite / Nimble / Advanced`) gates boot, project opens, and tools before the user has even said what they are building.
5. **Unreliable Hub project creation & zero chat handoff:** `kleron_create_project` creates a bare `git init` folder (no initial commit, `.gitignore`, wiki, or `AGENTS.md`), returns `created: true` before the window opens the space (often failing to switch view when another space is mounted behind Hub), and cannot move the live Hub chat into the new space. Hub's `"New project"` button simply calls `openFolder()`.
6. **Peek inverted:** `HubSpacesColumn` disables Space Peeks unless `atHub` is true — the exact inverse of where Space Peek is most valuable (peeking at other live spaces from *inside* a space).

---

## Locked Decisions

| # | Decision |
|---|---|
| **HB1** | **Hub, not a dashboard.** Drop the static logo/greeting header, permanent 3-column walls, and boxed metric/widget grids. Render prose-first Hub conversations over `HubBackdrop` using floating `fx-panel` surfaces and Kleron's semantic tokens (`bg-canvas`, `bg-default`, `bg-elevated`, `border-default`). *(Locked 2026-12-30.)* |
| **HB2** | **Calm Pulse is the sole Hub entry surface.** Empty Hub chat opens with a single human-voice catch-up sentence whose space names are clickable Quick-Act links (or a quiet prompt when idle), the clean composer, and three quiet starter actions (`Work through N waiting`, `Start a mission`, `Start a project`). Drop Adaptive Launchpad and `hub.entryStyle`. *(Locked 2026-12-30.)* |
| **HB3** | **Whisper-quiet live pulse.** When live spaces are running or waiting, surface a single compact floating pulse pill at top-right (`N live · M need you` or `N live · K running`) that opens the Needs-You Queue on click. When everything is quiet, the pill disappears completely. *(Locked 2026-12-30.)* |
| **HB4** | **Unified adjoined Spoke sidebar (`SideChat`).** All spoke-level interactions — Space Quick-Act threads, Familiar threads, and the Needs-You Queue — open in a single adjoined `fx-panel` (`w-96`, docked right on Hub; floating `bottom-left` overlay inside a Space). Auto-hidden whenever unused. Clicking a Familiar never hijacks the center Hub window. *(Locked 2026-12-30.)* |
| **HB5** | **Auto-advancing Needs-You Queue.** Opening Needs-You from the pulse pill, left strip, or catch-up line puts `SideChat` into Queue mode (`Needs you · X of Y · Skip`). Decisions span both Space blockers (`AskUserQuestion`, `ExitPlanMode`, tool permissions) and Familiar asks. Answering resolves the blocker in place, resumes the background agent, automatically advances to the next waiting item, and closes the sidebar when the queue empties. Supports `1`–`4` option hotkeys, `S` skip, and `Esc` dismiss. *(Locked 2026-12-30.)* |
| **HB6** | **Full inline resolution (Questions, Plans, Permissions, Steer).** Remove the UI restriction forcing `AskUserQuestion` and `ExitPlanMode` to switch spaces. Reuse `ChatPermissionPrompt` / store answer actions (`answerQuestions`, `allowPermission`, `denyPermission`) inside `SideChat` and inline Mission rows, plus a compact 1-line steer composer to message a running space without switching. *(Locked 2026-12-30.)* |
| **HB7** | **Baked-in mid-chat Needs-You bar (secondary flow).** Inside active Hub and Mission threads, waiting items from *other* spaces/Familiars appear as a single quiet nudge line directly above the composer (`Space · contextual action · Answer here · Queue`). Clicking `Answer here` expands a compact inline answer card right above the composer so users can clear blockers mid-chat without shifting focus. *(Locked 2026-12-30.)* |
| **HB8** | **Expanded Left Strip with contextual action sub-lines.** The expanded Hub left rail (`w-64`) holds Hub threads (`New chat`, active Missions, `New project`, `Needs you` count), **Spaces**, **Familiars**, and **Usage**. Under each live Space, render its exact contextual action text when waiting (`Choose mission storage format`, `Review 4-file landing plan`, `Allow firmware upload` in `text-warning`), its running job title when active (`text-muted`), or `Ready to review` (`text-success`). Omit generic `"Live"` / `"Idle"` filler. Click opens `SideChat`; double-click or hover `↗` enters the space. *(Locked 2026-12-30.)* |
| **HB9** | **Upgraded Space Peek inside Spaces.** Folded left strip (`w-15`, always folded inside a Space) renders `fx-raised` space tiles with `UChip` status dots. Hovering any space tile from *inside* a space shows an interactive Space Peek whose running agents are clickable to pop open the floating Quick-Act `SideChat` right over the current workspace. *(Locked 2026-12-30.)* |
| **HB10** | **Familiars consolidated into the Left Strip.** Remove `HubSquadBox`, `HubColumnStrip`, and duplicate Familiar surfaces from the Hub right column. Familiars live solely in the Left Strip: compact rows with real `FamiliarAvatar` (live expression `working` / `needs` / `idle` / `asleep`) + contextual 1-line status when expanded, folding to pure `FamiliarAvatar` tiles with hover peeks when collapsed or inside a Space. *(Locked 2026-12-30.)* |
| **HB11** | **Single Familiars Ops Popover & unified state.** Today's Brief, daily allowance/quota meter, global Pause/Resume all, next check-in, and Familiars Settings live in one `Brief` popover on the Left Strip's Familiars header. Consolidate the four drifting status-to-text mappers into one shared `presentFamiliarStatus()` helper and keep per-Familiar Pause/Domain File inside the adjoined Familiar `SideChat` header. *(Locked 2026-12-30.)* |
| **HB12** | **Retire `"Squad"` terminology completely.** Use **Familiar** (singular) and **Familiars** (plural) exclusively across every UI label, Settings tab (`Squad` → `Familiars`), command palette entry, and user-facing doc. *(Locked 2026-12-30.)* |
| **HB13** | **Elevated Agent Usage in Hub Left Strip.** Elevate Kleron's plan/provider usage readouts (reusing `BottomBarPlanUsage` / `ProviderUsageDetails` data, thresholds, and popovers) into a broken-out `Usage` section at the bottom of the expanded Hub left strip so users can scan Claude (`5h`/`7d`), Codex, Antigravity, OpenRouter, etc. at a glance. Inside a Space, usage remains relegated to the bottom status bar (`BottomBar.vue`). *(Locked 2026-12-30.)* |
| **HB14** | **Explicit Missions thread mode (never "Orchestration").** Multi-space long-running goals are called **Missions**. Starting a Mission lives outside the composer (`Start a mission` entry action or command palette) — never as an extra toggle cluttering the composer footer row. Invoking `Start a mission` places a removable `Mission` chip inside the composer and switches its placeholder to *"What should be true when it's done?"* to nudge outcome-oriented prompts. *(Locked 2026-12-30.)* |
| **HB15** | **Mission draft gate & floating milestone overlay.** Submitting a new Mission first presents a cross-space draft plan with *"Nothing starts until you say so."* Once started, a single hairline bar pins at the top of the Mission thread (`title · X of Y complete · Auto-resume [switch]`). Expanding the milestones opens a **floating overlay dropdown** (`position: absolute` over chat, `Esc` / click-away to close) so it never shifts the chat layout. *(Locked 2026-12-30.)* |
| **HB16** | **Always isolated worktrees + Mission worktree settlement.** Every Mission child run executes in an isolated git worktree named `mission/<mission-slug>/<milestone-slug>` so the user can work freely on a space's active checkout while Missions touch that space and others concurrently. As milestones finish (or at Mission wrap-up), the Mission agent **settles** each worktree — proposing merge into the target branch or opening a PR, surfacing any conflicts to `Needs you`, and cleaning up settled worktrees after confirmation. *(Locked 2026-12-30.)* |
| **HB17** | **Event-driven callbacks, Hub SQLite persistence, and Auto-resume guardrails.** Persist Mission metadata, milestones, and child-run links in Hub SQLite alongside `hubConversations`. Upgrade `kleron_space_dispatch` so dispatched child runs notify the originating Mission thread on `needs-you`, completion, or failure. Child runs render inside the thread as one unified `divide-y` collapsible `JobRow` list with inline resolution and quiet `USeparator` progress updates. On **child failure** or **app restart**, automatically pause `Auto-resume` and surface a Needs-You / explicit **Resume Mission** control (never silently re-running edits on boot). Cap consecutive automatic turns (default `10`) before pausing for user check-in. *(Locked 2026-12-30.)* |
| **HB18** | **Hub-native Missions with optional Kanban links, Familiar milestones & quiet In-Space surfacing.** Missions track milestones natively in Hub SQLite (never auto-spamming space Kanban boards), can optionally bind to existing Kanban cards/workstreams, and can assign milestones to Spaces **or** Familiars (e.g., Pip for docs, Orin for CI). Inside a Space being touched by an active Mission, surface it quietly without adding panels: a clickable chip in `BottomBar.vue` (`Mission · <title>`) that opens floating Quick-Act / links to the Hub Mission, plus a 1-line `Part of Mission: <title> ↗` header on any opened Mission child chat. *(Locked 2026-12-30.)* |
| **HB19** | **Hub IS Onboarding (retire modal `OnboardingWizard`).** Replace the detached `OnboardingWizard.vue` modal with a calm, inline 2-step first-run flow inside the Hub canvas: `1. Connect your agents` (auto-detected CLIs, Ollama, API keys) → `2. Comfort & Accessibility` (color mode, text/UI scale, reduce motion — skippable) → drops straight into Hub Chat or New Project. Familiars are not forced during first run; they remain one click away in the Left Strip (`Activate Familiars`). *(Locked 2026-12-30.)* |
| **HB20** | **Fully retire Experience Modes (clean cut + rename `Orchestration` → `Standard`).** Remove `Lite / Nimble / Advanced` (`experience.mode`, `requireMode()`, `modeSelected()`, `minTier` gating, and per-mode default layers) in Hub 2.0. Clean-cut existing users onto the Hub 2.0 default baseline while preserving any explicit user-saved setting overrides. Rename the legacy default layout preset `Orchestration` (`src/renderer/src/stores/layout.ts`) to `Standard`, and expose layout presets to `kleron_change_settings` so the Hub agent can tailor workspaces with user approval. *(Locked 2026-12-30.)* |
| **HB21** | **Conversational New Project + Lightweight Blueprints (no folder input).** Replace static boilerplate templates with **Lightweight Blueprints** (Web App, Embedded & Electronics, Game Dev, CLI / Systems, Writing & Knowledge, Blank) plus **user-savable custom Blueprints** (`~/.kleron/blueprints/*.json`). Omit manual folder-path form fields: the agent infers a clean default path (e.g. `~/Projects/<slug>`), asks 1–2 quick domain clarifiers, and honors any custom path mentioned in chat. Blueprints configure `.kleron/`, tailored `AGENTS.md`, `.gitignore`, layout preset & panels, and an agent setup playbook so fresh tooling scaffolds on demand. *(Locked 2026-12-30.)* |
| **HB22** | **Unified project creation & live Hub chat move.** Both Hub UI `"New project"` and `kleron_create_project` share one creation pipeline: create directory, `git init` + initial commit (so worktree dispatches succeed immediately), seed `.kleron/` + Blueprint files, apply recommended layout preset, await confirmed space open & view switch (fixing the already-mounted-space bug), and optionally **move the live Hub chat** directly into the newly opened space's database (reusing/extending `moveConversationRows` in `src/main/services/ChatDatabase.ts`). *(Locked 2026-12-30.)* |

---

## Architecture & Codebase Impact

### 1. Hub Layout, Spoke Sidebar & Elevated Usage (`src/renderer/src/`)
- **`views/Hub.vue`**: Remove static logo/greeting header, `experience.mode` alert, and permanent right `<aside>` (`HubNeedsYou`, `HubSquadBox`, `HubColumnStrip`). Render Calm Pulse center surface (`HubEntry` / `HubChat` / `MissionChat` / `HubFirstRun`) paired with on-demand adjoined `HubSideChat` (`fx-panel w-96`).
- **`components/hub/HubSpacesColumn.vue` & `SpacesStrip.vue`**:
  - Render contextual action sub-lines via one shared selector (`waiting action` > `running title` > `ready to review` > none).
  - Embed consolidated Familiars list + single `Brief` popover; delete `HubSquadBox.vue`, `HubColumnStrip.vue`, and duplicate pause controls.
  - Extract shared usage readout helpers from `BottomBarPlanUsage.vue` and mount `UsageStrip` in the expanded Hub left strip (reusing `ProviderUsageDetails.vue` popover). Keep `BottomBar.vue` usage intact inside Spaces.
  - Re-enable interactive `SpacePeek` when `!atHub` (inside Spaces) with clickable running agent rows opening floating `HubSideChat`.
- **`composables/useNeedsYou.ts` & `ChatPermissionPrompt`**:
  - Surface structured `AskUserQuestion` and `ExitPlanMode` payloads for Hub consumption instead of `actions: []`.
  - Wire `resume` / `lost` handling and permission-mode recording for background live spaces so `HubSideChat` and `MidChatNeedsBar` answer/approve cleanly without entering the space.
  - Implement deterministic queue ordering (oldest waiting first, `Skip` rotates to tail, auto-advance on resolution, auto-close on empty).

### 2. Familiars Consolidation & Rename
- Rename all user-facing `"Squad"` copy to `"Familiars"` across `src/shared/settings/sections.ts`, `src/renderer/src/components/hub/`, `src/renderer/src/components/settings/`, command palette labels, and wiki docs.
- Extract `presentFamiliarStatus()` replacing the four separate mappers (`HubSquadRow.doing`, `FamiliarTile.label`, `FamiliarPeek.banner`, `HubSquadBox.banner`).
- Keep internal DB/IPC identifiers (`squad.db`, `squad:*` channels) stable in Hub 2.0 to avoid risky storage migrations; rename user-facing surfaces and new code only.

### 3. Missions, Isolated Worktrees & Settlement (`src/main/` & `src/shared/`)
- **Persistence (`ChatDatabase.ts` / Hub SQLite)**: Add `hub_missions` and `hub_mission_milestones` tables (`id`, `conversation_id`, `title`, `status`, `auto_resume`, `auto_turn_count`, `target_kind: 'space' | 'familiar'`, `space_id`, `familiar_id`, `child_chat_id`, `worktree_path`, `branch_name`, `card_id`).
- **Dispatch & Callbacks (`src/main/kleron-tools/hub.ts`, `composables/useHubDispatch.ts`)**:
  - Extend `kleron_space_dispatch` with optional `missionId`, `milestoneId`, `cardId`, and worktree naming `mission/<mission-slug>/<milestone-slug>`.
  - Support Familiar-targeted milestones through existing Familiar dispatch/thread seams.
  - Listen on dispatched child session lifecycle (`origin.kind === 'hub'`): push structured updates to the Mission thread on `needs-you`, completion, or failure.
  - Enforce guardrails: pause `auto_resume` on child failure or app restart (mark active runs `interrupted` on boot with explicit **Resume Mission** CTA), cap consecutive automatic turns at `10` (`missions.maxAutoTurns`).
- **Worktree Settlement (`kleron_mission_settle` / git helpers)**: Provide clean merge / PR-creation / cleanup actions for the Mission agent to settle finished milestone worktrees, escalating conflicts to `Needs you`.
- **In-Space Surfacing**:
  - `BottomBar.vue` right side: show a quiet clickable `Mission · <title>` chip whenever an active Mission has a worktree run in the currently visible space.
  - `Chat.vue`: render a quiet 1-line `Part of Mission: <title> ↗` header on any opened Mission child chat.

### 4. Retiring Experience Modes & Inline Hub Onboarding
- **Remove Experience Modes**:
  - Remove `experience.mode` gating in `stores/onboarding.ts` (`requireMode()`), `src/main/kleron-tools/gate.ts` (`modeSelected()`, `PRE_MODE_TOOL_NAMES`), `src/main/kleron-tools/modeSteer.ts`, and `src/shared/settings/modes.ts` (`resolveModeDefaults`, `tier` checks in `modes.test.ts`).
  - Clean-cut `SETTINGS_DEFAULTS` (`src/shared/settings/defaults.ts`) to the uncluttered Hub 2.0 baseline; keep explicit user overrides in `migrate.ts` and drop `experience.mode`.
  - Rename layout preset `Orchestration` → `Standard` in `src/renderer/src/stores/layout.ts` and `src/shared/commands.ts`; expose layout presets as `writableByAgent` via `kleron_change_settings`.
- **Inline First-Run**: Replace modal `OnboardingWizard.vue` with inline 2-step `HubFirstRun.vue` inside the Hub canvas (`1. Connect agents` → `2. Comfort & Accessibility`).

### 5. Lightweight Blueprints, Unified Project Creator & Live Chat Move
- **Blueprint Registry (`src/shared/blueprints.ts`, `src/main/services/BlueprintService.ts`)**: Built-in Blueprints (`web`, `embedded`, `game`, `cli`, `writing`, `blank`) + custom Blueprints under `~/.kleron/blueprints/*.json` + `"Save Space as Blueprint"` action.
- **Unified Creator (`src/main/services/ProjectCreatorService.ts` + `kleron_create_project`)**:
  1. Create directory, run `git init`, write `.gitignore`, `.kleron/` starter (wiki index, kanban board), tailored `AGENTS.md`, and create an initial commit.
  2. Emit open request and **await** renderer confirmation that the space mounted and switched into view (fixing `syncToProject` when a space is already mounted behind Hub).
  3. When `moveChatId` is set, migrate the live Hub conversation into the space's SQLite DB via `ChatDatabase.moveConversationRows`, rebind the session, and open the chat panel in the new space.
- Fix macOS `dialog.showOpenDialog` in `src/main/ipc/projectHandlers.ts` to include `createDirectory`.

---

## Palette Entries, Shortcuts & Settings

Ship alongside each phase (never as a later polish pass):

- **Command Palette**:
  - `Hub: Start a Mission`
  - `Hub: Open Needs-You Queue`
  - `Hub: New Project from Blueprint`
  - `Space: Save Current Space as Blueprint`
  - `Familiars: Open Today's Brief` / `Familiars: Pause All` / `Familiars: Resume All` (replacing `"Squad"` entries)
  - Rename `Layout: Orchestration` → `Layout: Standard`
- **Shortcuts**:
  - Preserve `ctrl_alt_j` (Hub), `ctrl_alt_k` (Back to space), `ctrl_alt_b` (Strip).
  - Queue mode hotkeys (when `HubSideChat` is in Queue mode and no text input is focused): `1`–`4` pick option, `S` skip, `Esc` close.
  - Mission floating milestone overlay closes on `Esc`.
- **Settings**:
  - Rename `Squad` tab → `Familiars`.
  - `hub.showUsageInStrip` (boolean, default `true`).
  - `missions.defaultAutoResume` (boolean, default `true`).
  - `missions.maxAutoTurns` (number, default `10`).
  - Remove `experience.mode` from `SettingsGeneral.vue` and `src/shared/settings/`.

---

## Implementation Phases

Ordered to minimize file-overlap conflicts and ship clean, testable increments ahead of Detached Spaces:

### P1 — Calm Hub Shell, Unified Spoke Sidebar, Queue & Elevated Usage
- Strip Hub static greeting header and permanent right column; mount Calm Pulse entry + adjoined `HubSideChat` (docked right on Hub, floating bottom-left inside Spaces).
- Add contextual action sub-lines under Spaces in Left Strip and re-enable clickable `SpacePeek` inside Spaces.
- Extract shared usage readout helpers from `BottomBarPlanUsage.vue` and mount `UsageStrip` in Hub Left Strip (`hub.showUsageInStrip`).
- Enable inline `AskUserQuestion` and `ExitPlanMode` resolution in `HubSideChat`, Queue mode (`Skip`, auto-advance, `1`–`4` / `S` / `Esc`), and baked-in `MidChatNeedsBar`.

### P2 — Familiars Consolidation & "Squad" Retirement
- Move Familiars fully into Left Strip (compact rows + single `Brief` popover when expanded, pure `FamiliarAvatar` tiles when folded) and route Familiar opens to `HubSideChat`.
- Delete `HubSquadBox.vue`, `HubColumnStrip.vue`, and redundant pause/status helpers; ship unified `presentFamiliarStatus()`.
- Rename all user-facing `"Squad"` strings, Settings tab, and palette commands to `"Familiars"`.

### P3 — Missions, Isolated Worktrees & Settlement
- Add Hub SQLite persistence (`hub_missions`, `hub_mission_milestones`), `Start a mission` entry actions (outside composer footer), removable `Mission` chip + *"What should be true when it's done?"* nudge, and draft confirmation gate.
- Render pinned hairline Mission bar with floating overlay milestone dropdown (zero layout shift) and unified collapsible `JobRow` stream updates.
- Wire isolated worktrees (`mission/<mission-slug>/<milestone-slug>`), event-driven dispatch callbacks, Familiar milestones, optional Kanban card links, `Auto-resume` with failure/restart pause + turn cap, Mission worktree settlement, and quiet In-Space surfacing (`BottomBar` chip + child chat header).

### P4 — Retiring Experience Modes & Inline Hub Onboarding
- Retire `experience.mode`, `requireMode()`, `modeSelected()`, and `minTier` gating; clean-cut defaults preserving explicit user overrides.
- Rename default `Orchestration` layout preset → `Standard` and expose layout presets to `kleron_change_settings`.
- Replace modal `OnboardingWizard.vue` with inline 2-step `HubFirstRun.vue` (Agents → Comfort & Accessibility).

### P5 — Lightweight Blueprints, Unified Project Creator & Live Chat Move
- Implement `BlueprintService` (built-in Blueprints + `~/.kleron/blueprints/*.json` + `"Save Space as Blueprint"`).
- Build unified `ProjectCreatorService` (`git init` + initial commit + `.kleron/` + `AGENTS.md` + awaited space switch + macOS `createDirectory` fix).
- Wire conversational New Project flow (no folder input) and live Hub-to-Space chat migration via `ChatDatabase.moveConversationRows`.
