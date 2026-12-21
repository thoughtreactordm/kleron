---
title: 'Spec: 0.30.0 QoL, Bug Fixes & Agent Self-Awareness'
created: '2026-12-17T22:00:00.000Z'
updated: '2026-12-17T22:00:00.000Z'
---
**Status:** Cut to Board · **WS64** (`ws64/integration`) · **0.30.0 Public Beta** · 2026-12-17 · Related to [[early-0-30-0-tweaks-and-polish]], [[spec-0-29-0-qol-and-fixes]], [[spec-experience-modes]], [[spec-model-picker-upgrades]], [[spec-hub]]

---

## 1. Why

Ahead of Kleron's first public beta (`0.30.0`), three high-visibility regressions and a cluster of everyday ergonomic gaps directly affect first impressions for both new and power users:

1. **Multi-space & model-picker papercuts break trust.** Wiki recents bleed across spaces until the panel is closed and reopened; switching models via Favorites/Recents flashes the effort row and breaks effort toggling; and Antigravity CLI's newer native `ask_question` tool collides with Kleron's MCP `kleron_ask_user` UI, causing agent questions to drop or bypass Kleron's question card.
2. **Expected desktop power-user gestures are missing.** Middle-click (`auxclick`) currently only closes doc tabs; clicking links/items across Wiki, Artifacts, Kanban, Explorer, and Chat pills cannot reuse tabs or force splits. Double-clicking a Kanban workstream group header does not drill into that workstream. Chat ↔ Editor mode switching has one fixed behavior instead of user preferences.
3. **Bounded settings feel clunky.** Numeric ranges render as plain number boxes and 3–4-choice enums render as dropdowns even when a slider or segmented toggle group is dramatically faster and clearer.
4. **Agents are blind to Kleron itself.** `kleron_change_settings` only knows 9 hardcoded keys; agents have zero ability to read current settings, check whether a feature/setting matches a user's request, or teach users how Kleron features work. Meanwhile, native provider checklists (`update_steps`, `TodoWrite`, `update_plan`) regress into generic tool chips instead of feeding `ChatTaskChecklist`.

---

## 2. Locked Design Decisions

| ID | Decision | Details |
|---|---|---|
| **Q1** | **Fix Wiki recents cross-space bleed** | Isolate recents per space/project key in `src/renderer/src/stores/wiki.ts` so switching spaces immediately reflects the active space's recents and late writes never land under the wrong space key. |
| **Q2** | **Fix Model Selector effort toggle across Favorites/Recents** | Stabilize provider/model selection transitions in `src/renderer/src/components/shared/AgentSelector.vue` so selecting any favorite or recent model updates provider capability metadata cleanly without flashing or locking out effort toggles. |
| **Q3** | **Resolve Antigravity native `ask_question` collision** | Ensure Antigravity/ACP questions reliably surface in Kleron's interactive question UI — either by bridging native `ask_question` through `KleronMcpInteractionBroker` in the ACP/Antigravity adapter or explicitly steering/disabling the colliding native tool in favor of `kleron_ask_user`. |
| **Q4** | **Kanban workstream group card double-click** | Double-clicking a workstream group header in `KanbanColumnWorkstreamGroup.vue` opens that workstream's scoped board view. Guard against event interference with the collapse button and other interactive controls inside the header. |
| **Q5** | **Middle-click & `Shift+middle-click` open semantics** | **Middle-click** (`auxclick`, button `1`) opens/focuses the target in an existing matching panel/tab (reusing it when present, opening one if not). **`Shift+middle-click`** forces opening in a new panel/split where the panel supports multiple instances. Every programmatic open routes through `useLayoutStore.resolvePosition` so panels stay off rails. Covers Wiki, Artifacts, Kanban cards, Chat pills, and Explorer. |
| **Q6** | **Declarative bounded Settings controls** | Drive control selection directly from `src/shared/settings/metadata.ts` hints (numeric `min`/`max`/`step` → `USlider` + numeric readout; small non-boolean `enum` / option sets → segmented toggle group instead of dropdown). Zero per-tab ad-hoc rewrites. |
| **Q7** | **Independent Chat ↔ Editor switch toggles** | Add two independent settings controlling `setWorkspaceMode` in `src/renderer/src/stores/layout.ts`: (1) *Chat → Edit*: keep active chat open as a panel vs. hide; (2) *Edit → Chat*: promote the most recent/live chat to active chat. |
| **Q8** | **Metadata-backed `kleron_get_settings` + expanded `kleron_change_settings`** | Add read/search MCP tool `kleron_get_settings` backed directly by `SETTINGS_METADATA` + current resolved values. Replace the hardcoded 9-key `SAFE_SETTINGS_KEYS` allowlist in `kleron_change_settings` with metadata-driven agent access levels (`'hidden' \| 'read' \| 'write-gated'`). Every write remains approval-gated via `gateOr`. |
| **Q9** | **Security & permission keys stay strictly read-only** | Secrets/API keys/tokens are `'hidden'` (unreadable and unwritable). Permission-relaxing / security keys (e.g., delegate shell execution, auto-approve / FAFO defaults, sandbox bypasses) are `'read'` only: agents can inspect their state and tell the user exactly where to toggle them, but cannot propose writes to them. |
| **Q10** | **On-demand `kleron_help` feature guide tool** | Keep system prompts lean by adding an on-demand read-only `kleron_help` MCP tool backed by a curated built-in Kleron product guide (panels, Experience Modes, workflows, keybindings, settings groups) so agents can teach users accurately when asked. |
| **Q11** | **Unify native provider checklists into `ChatTaskChecklist`** | Map Antigravity's `update_steps` (currently remapped to `TodoWrite`), Claude's `TodoWrite`, and Codex's `update_plan` into the same `ChatTaskChecklist` pipeline (`TaskCreate`/`TaskUpdate` or unified checklist reducer in `streamIngest.ts`) so all providers populate the live checklist above the composer instead of noisy generic chips. |

---

## 3. Codebase Anchors & Root-Cause Notes

### 3.1 Bug Fixes (`Q1`–`Q3`)
- **Wiki recents (`Q1`):** `src/renderer/src/stores/wiki.ts` (`loadRecents`, `persistRecents`, space switch hooks around lines 116–156, 418–442) feeds `WikiEmptyState.vue` and `WikiPanel.vue`. Verify that:
  1. `recents` is either keyed per `spaceId`/`projectPath` in a reactive map or synchronously reset + reloaded on `shownSpaceId` change.
  2. `persistRecents` captures the owning project path at call time rather than reading a possibly-stale active ref.
- **Model Selector effort toggle (`Q2`):** `src/renderer/src/components/shared/AgentSelector.vue` (favorites/recents around lines 570–827, effort row ~635) + `src/shared/models/pickerPrefs.ts` + `ComposerControlsCluster.vue` / `ComposerTuneStrip.vue`. Trace why switching between two `provider:model` favorites fails to recompute/commit provider effort capabilities without flashing, while switching providers via the main provider list works. Add a unit/component test covering favorite-to-favorite switching across same and different providers (including Claude-only `max`/`ultracode` filtering per `AGENTS.md`).
- **Antigravity `ask_question` collision (`Q3`):** `src/main/adapters/acp/events.ts`, `src/main/adapters/antigravity/agyChat.ts`, `src/main/services/KleronMcpInteractionBroker.ts`. Inspect the exact NDJSON shape emitted when Antigravity invokes native `ask_question` (check `src/main/adapters/antigravity/__fixtures__/agy-acp/*.ndjson`) and decide between:
  - Bridging native `ask_question` directly into `KleronMcpInteractionBroker` (best UX: works even when the model picks native `ask_question`), **and/or**
  - Adding an Antigravity-specific steer in `modeSteer.ts` instructing it to prefer `kleron_ask_user`.

### 3.2 Ergonomics & Controls (`Q4`–`Q7`)
- **Kanban workstream double-click (`Q4`):** `src/renderer/src/components/panels/kanban/KanbanColumnWorkstreamGroup.vue`. Bind `@dblclick.stop` on the workstream group header, early-returning if `event.target` is inside a `button`, `[role="button"]`, `a`, or the collapse control. Ensure single-click selection and collapse toggle remain crisp without double-firing.
- **Middle-click & `Shift+middle-click` (`Q5`):** Create a small shared composable/helper (e.g., `useAuxOpen` or `openTargetWithIntent(target, { forceNewPanel: event.shiftKey })`) consumed via `@auxclick` (checking `event.button === 1`, plus `@mousedown.middle.prevent` to suppress OS auto-scroll) across:
  - File Explorer tree items
  - Wiki sidebar list, recents, and inline `[[wikilinks]]`
  - Artifacts list & preview links
  - Kanban cards & linked spec references
  - Chat clickable file/doc/card pills
  - All opens route through `useLayoutStore.resolvePosition` (never direct `api.addPanel`, staying off edge rails per `AGENTS.md`).
- **Bounded Settings controls (`Q6`):** Extend `SettingMetadata` in `src/shared/settings/metadata.ts` with optional UI hints:
  ```ts
  uiControl?: 'slider' | 'segmented' | 'select' | 'input'
  min?: number
  max?: number
  step?: number
  unit?: string // e.g. 'px', 'ms', '%'
  ```
  - Auto-default rule when `uiControl` is omitted: numeric keys with both `min` and `max` render a Nuxt UI `USlider` paired with a live value badge/input; `enum` keys with 2–4 short options render a Nuxt UI segmented toggle group (`URadioGroup` card/table variant or `UFieldGroup` button group); larger enums keep `USelect` / `USelectMenu`.
  - Wire once in the shared Settings field renderer (`src/renderer/src/components/settings/`) so every existing and future tab upgrades automatically.
- **Chat ↔ Editor mode toggles (`Q7`):** `src/renderer/src/stores/layout.ts` (`setWorkspaceMode`, `applyWorkspaceMode`, `toEditorTopology`, `chatZoneGroup`). Respect the two new booleans:
  - `workspace.chatToEditKeepChat`: when `true`, transitioning Chat → Edit preserves the active chat as an open chat panel alongside the editor rather than hiding/tucking it; when `false`, current tuck behavior applies.
  - `workspace.editToChatFocusLatest`: when `true`, transitioning Edit → Chat promotes the most recently active/live chat (preferring an actively streaming chat, then most recently touched) into the center active chat slot.

---

## 4. Data Shapes, Metadata & Tool Contracts

### 4.1 Agent Settings Access Classification (`Q8`–`Q9`)

Add an explicit `agentAccess` property to `SettingMetadata` in `src/shared/settings/metadata.ts`:

```ts
export type SettingAgentAccess = 'hidden' | 'read' | 'write-gated'
```

- **`'hidden'`**: API keys, provider tokens, credentials, local secret paths. Never returned by `kleron_get_settings`, never accepted by `kleron_change_settings`.
- **`'read'`**: Security, permission-relaxing, and destructive settings (`delegator.allowShellCommands`, auto-approve / FAFO defaults, sandbox bypasses, external endpoint URLs, MCP server commands). Returned by `kleron_get_settings` with `writableByAgent: false` + `settingsTab` breadcrumb so the agent can guide the user. Rejected by `kleron_change_settings` with a clear message telling the agent where the user can change it manually.
- **`'write-gated'`**: Safe UX, theme, editor, layout, model-preference, and experience-mode keys. Writable via `kleron_change_settings`, always routed through `gateOr` (user approval card).

Unit test guard (mirroring `modes.test.ts`): fail tests if any secret/credential/permission key is accidentally marked `'write-gated'`.

### 4.2 New / Updated MCP Tools (`Q8`–`Q10`)

| Tool | Gate / Approval | Input | Returns |
|---|---|---|---|
| `kleron_get_settings` | Read-only (no approval) | `{ query?: string, group?: string, keys?: string[] }` | Matching non-hidden settings: `{ key, label, description, group, value, default, valueType, enum?, min?, max?, tier, writableByAgent }` |
| `kleron_change_settings` | `gateOr` (approval card every time) | `{ changes: Record<string, unknown>, reason?: string }` (validated against `SETTINGS_METADATA` + `agentAccess === 'write-gated'`) | Applied keys, rejected keys (with reason), or user-declined notice. Pre-mode guard (`experience.mode` only when unset) preserved. |
| `kleron_help` | Read-only (no approval) | `{ topic?: string, query?: string }` | Curated sections from Kleron's built-in feature/panel/shortcut/workflow catalog (derived from `src/shared/panels.ts`, `src/shared/shortcuts.ts`, Experience Modes, and concise bundled topic guides). |

### 4.3 Unified Native Checklist Mapping (`Q11`)

In `src/renderer/src/stores/chat/streamIngest.ts` (and/or adapter normalization in `src/main/adapters/`):
- Normalize `TodoWrite` (`{ todos: [...] }` or Antigravity's `{ steps: [...] }` mapped from `update_steps` in `agyChat.ts`) and Codex `update_plan` (`{ plan: [...] }`) into `conversationTasks` updates alongside `TaskCreate` / `TaskUpdate`.
- Suppress duplicate generic tool chips when a checklist tool updates `ChatTaskChecklist` cleanly (matching current `TaskCreate`/`TaskUpdate` behavior).
- Preserve compatibility with Kleron MCP `kleron_task_create` / `kleron_task_update` (if an agent uses native `update_steps` OR MCP task tools, whichever fires updates the same checklist cleanly without competing duplicate entries).

---

## 5. UI Surfaces, Settings, Palette & Shortcuts

### 5.1 New Settings (`src/shared/settings/`)

| Key | Type | Default | `tier` | `agentAccess` | Description |
|---|---|---|---|---|---|
| `workspace.chatToEditKeepChat` | `boolean` | `false` | `'ungated'` (workspace navigation preference) | `'write-gated'` | Keep the active chat open as a panel when switching from Chat mode to Editor mode. |
| `workspace.editToChatFocusLatest` | `boolean` | `true` | `'ungated'` (workspace navigation preference) | `'write-gated'` | Focus the most recent or actively running chat when switching from Editor mode to Chat mode. |

*(Both wired into the Workspace/General Settings tab via `settingModel(...)`.)*

### 5.2 Palette & Shortcuts
- Existing Chat ↔ Editor mode switch command/shortcut automatically honors the two new settings.
- Middle-click & `Shift+middle-click` documented in the Shortcuts / Help catalog (`kleron_help`).

---

## 6. Workstream & Card Cut

| Wave | Card | Branch | Scope |
|---|---|---|---|
| **Wave 1** (parallel) | `WS64-1` | `ws64/beta-bug-fixes` | Fix wiki recents bleed (`Q1`), Model Selector effort toggle (`Q2`), and Antigravity `ask_question` collision (`Q3`) + regression tests. |
| **Wave 1** (parallel) | `WS64-2` | `ws64/navigation-ergonomics` | Kanban workstream double-click (`Q4`), shared middle-click / `Shift+middle-click` open helper across all 5 surfaces (`Q5`), Chat ↔ Editor switch toggles (`Q7`). |
| **Wave 1** (parallel) | `WS64-3` | `ws64/bounded-settings-controls` | Extend `SettingMetadata` with `uiControl`/`min`/`max`/`step`/`unit` (`Q6`), render `USlider` + segmented toggle groups across Settings tabs. |
| **Wave 2** | `WS64-4` | `ws64/agent-self-awareness` | Add `agentAccess` to `SETTINGS_METADATA` + guard tests, implement `kleron_get_settings`, generalize `kleron_change_settings`, add `kleron_help` (`Q8`–`Q10`). Depends on `WS64-3`. |
| **Wave 2** (parallel) | `WS64-5` | `ws64/unified-checklists` | Unify `update_steps` / `TodoWrite` / `update_plan` into `ChatTaskChecklist` (`Q11`) + adapter/store tests. |
