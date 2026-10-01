---
taskId: 01M37R44GZFKZEFJSY12MCTCYK
title: >-
  Lite chat bounds: hide FAFO (forced worktree isolation), effort ceiling +
  hidden picker, no Auto permission
status: in-review
priority: high
labels:
  - experience-modes
  - chat
  - safety
workstream: WS24
workstreamId: WS24-9
dependsOn:
  - 01M37NY917H47P08CM6HTA4F7F
effort: high
order: 26
created: '2026-09-23T18:23:23.165Z'
updated: '2026-09-29T18:07:14.880Z'
---
**Goal:** Lite chats are safely bounded. They always run in a worktree, at a capped effort, and never in Auto permission mode. Users who don't understand the escape hatches can't turn them up. All three bounds are overridable settings (D2 pattern); the keys land in WS24-1. Spec: [[spec-experience-modes]] § 4.7.

### Settings (added in WS24-1)

- `chat.allowFafo` (bool, min nimble)
- `chat.showEffortPicker` (bool, min nimble)
- `chat.effortCeiling`: `'low' | 'medium' | 'high' | 'xhigh' | 'max' | 'ultracode' | 'unlimited'`. Base `'unlimited'`, tier values `{ lite: 'medium' }`.
- `chat.allowAutoPermission` (bool, min nimble)

### Scope

- **FAFO:**
  - When `chat.allowFafo` is false, hide the composer toggle (`ComposerControlsCluster.vue`), the `chat:toggle-fafo` palette command, and the `chat.fafo.toggle` shortcut, plus any FAFO affordance in `AgentSelectorBar.vue` / `AgentRunCard.vue`.
  - **Enforce at the resolve point, not just the UI:** `chatStore.fafoFor()` reports false when disallowed, and `resolveStreamCwd` (`useKickoff.ts`) plus the one-shot kickoff worktree path both treat FAFO as off.
  - Resolution for non-git projects under forced isolation is WS24-12; until it lands, keep the existing fallback.
- **Effort:**
  - One shared resolver (e.g. `resolveEffectiveEffort(agent, requested, settings)`), used by every path that sends effort:
    - composer send
    - restored `chat.lastComposerSelection`
    - kanban card kickoff effort
    - `/task` kickoffs
    - Ouro/delegate if they pass effort
  - Clamp to the highest level ≤ ceiling that the agent's brand supports (`max` / `ultracode` are Claude-only; follow the existing per-brand effort filtering).
  - If the picker is hidden, send the ceiling (clamped per brand) rather than '' (the agent default), so Lite runs at a known, bounded level regardless of CLI defaults. Brands with no effort support are unaffected.
  - Hide the effort dropdown when `chat.showEffortPicker` is false. When shown, only offer levels ≤ ceiling.
- **Permission mode:**
  - When `chat.allowAutoPermission` is false, the permission toggle offers Default + Plan only. A stored or persisted `'auto'` resolves to `'default'` at send time.
  - Audit the non-Claude brands for their equivalent auto-approve/yolo modes and apply the same bound where one exists. **Verify each CLI's actual flags; don't copy flags across brands** (AGENTS.md).
- Surface all four settings in `SettingsChat.vue` (descriptions + WS24-6 tier badges) and `useSettingsSearch.ts`.

### Tests

- `resolveEffectiveEffort`: ceiling × brand support matrix, picker hidden vs shown, card effort `ultracode` under a `medium` ceiling.
- `resolveStreamCwd` with FAFO requested but disallowed → worktree path.
- Permission resolve: `'auto'` → `'default'` when disallowed.

### Verify

- In Lite: no FAFO or effort controls, and the permission toggle shows Default/Plan. A card kicked off with effort `max` runs at medium. The chat runs in a worktree.
- Override `chat.allowFafo` in Lite → the toggle appears and works.
- Verify in the live app with screenshots. `npm run lint && npm run typecheck` + vitest green.

### Lifecycle / sign-off

Push → in-review. Needs human GUI verification with Claude plus one non-Claude brand.
